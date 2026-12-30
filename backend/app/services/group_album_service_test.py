from datetime import datetime, timedelta, timezone
from unittest.mock import patch

import pytest
from app.models import Album, GroupAlbum
from app.models.group_settings import GroupSettings
from app.schemas.group_album import NominationGuessCreate
from fastapi import HTTPException, status


def _mark_selected(db_session, group_album: GroupAlbum):
    """Set selected_date to simulate cron having selected this album."""
    group_album.selected_date = datetime.now(tz=timezone.utc)
    db_session.commit()
    db_session.refresh(group_album)


def _nominate(db_session, group_id: int, user, **fields) -> GroupAlbum:
    """Give ``user`` a nomination of a fresh album in the group (pending unless overridden)."""
    n = db_session.query(Album).count()
    album = Album(spotify_album_id=f"nominated-{n}", title=f"Nominated {n}", artist="Artist")
    db_session.add(album)
    db_session.flush()
    ga = GroupAlbum(group_id=group_id, album_id=album.id, added_by=user.id, **fields)
    db_session.add(ga)
    db_session.commit()
    return ga


# ==================== DAILY SELECTION ====================



class TestListsDoNotLoadReviews:
    """List reads stamp has_any_review instead of loading every album review."""

    def _add_review(self, db_session, ga, user):
        from app.models import Review

        db_session.add(Review(album_id=ga.album_id, user_id=user.id, rating=6.0))
        db_session.commit()

    def test_get_todays_albums(self, db_session, group_album_service, sample_group, sample_user, sample_group_album):
        _mark_selected(db_session, sample_group_album)
        self._add_review(db_session, sample_group_album, sample_user)
        db_session.expire_all()

        [ga] = group_album_service.get_todays_albums(sample_group.id, sample_user)

        assert ga.status == "reviewed"
        assert "reviews" not in ga.albums.__dict__

    def test_get_catchup_albums(self, db_session, group_album_service, sample_group, sample_user, sample_group_album):
        sample_group.settings.catch_up_enabled = True
        sample_group_album.selected_date = datetime.now(tz=timezone.utc) - timedelta(days=2)
        db_session.commit()
        db_session.expire_all()

        [ga] = group_album_service.get_catchup_albums(sample_group.id, sample_user)

        assert ga.status == "selected"
        assert "reviews" not in ga.albums.__dict__


class TestSelectDailyAlbums:
    def test_select_one_album(
        self, group_album_service, sample_group, sample_group_album
    ):
        results = group_album_service.select_daily_albums(sample_group.id, n=1)

        assert len(results) == 1
        assert results[0].id == sample_group_album.id
        assert results[0].selected_date is not None

    def test_select_multiple_albums(
        self, group_album_service, sample_group, sample_group_album, sample_user, db_session
    ):
        from app.models import Album

        album2 = Album(spotify_album_id="spotify_2", title="Kid A", artist="Radiohead")
        db_session.add(album2)
        db_session.commit()
        db_session.refresh(album2)

        ga2 = GroupAlbum(
            group_id=sample_group.id, album_id=album2.id, added_by=sample_user.id
        )
        db_session.add(ga2)
        db_session.commit()

        results = group_album_service.select_daily_albums(sample_group.id, n=2)
        assert len(results) == 2
        assert all(ga.selected_date is not None for ga in results)

    def test_select_idempotent_same_day(
        self, group_album_service, sample_group, sample_group_album, db_session
    ):
        """Calling select_daily_albums again on the same day returns existing selection."""
        _mark_selected(db_session, sample_group_album)
        results = group_album_service.select_daily_albums(sample_group.id, n=1)
        assert len(results) == 1
        assert results[0].id == sample_group_album.id
        assert results[0].is_priority_pick is False

    def test_select_idempotent_does_not_add_more(
        self, group_album_service, sample_group, sample_group_album, sample_user, db_session
    ):
        """Running selection twice on the same day does not add new albums even if pool has more."""
        group_album_service.select_daily_albums(sample_group.id, n=1)

        album2 = Album(spotify_album_id="spotify_idem_2", title="Kid A", artist="Radiohead")
        db_session.add(album2)
        db_session.commit()
        db_session.refresh(album2)
        ga2 = GroupAlbum(group_id=sample_group.id, album_id=album2.id, added_by=sample_user.id)
        db_session.add(ga2)
        db_session.commit()

        second = group_album_service.select_daily_albums(sample_group.id, n=1)
        assert len(second) == 1
        assert second[0].id == sample_group_album.id

    def test_select_partial_pool_returns_available(
        self, group_album_service, sample_group, sample_group_album
    ):
        """When pool has fewer albums than requested, select all available instead of failing."""
        results = group_album_service.select_daily_albums(sample_group.id, n=5)
        assert len(results) == 1
        assert results[0].selected_date is not None

    def test_select_partial_pool_sends_notifications(
        self, group_album_service, sample_group, sample_group_album, sample_user, db_session
    ):
        """Partial pool selection creates a pool-low notification for each group member."""
        from app.models.notification import Notification
        from app.schemas.notification import NotificationType

        group_album_service.select_daily_albums(sample_group.id, n=5)

        notif = db_session.query(Notification).filter(
            Notification.user_id == sample_user.id,
            Notification.type == NotificationType.nomination_pool_low,
        ).first()
        assert notif is not None
        assert notif.group_id == sample_group.id

    def test_select_empty_group_raises(self, group_album_service, sample_group):
        with pytest.raises(HTTPException) as exc_info:
            group_album_service.select_daily_albums(sample_group.id, n=1)
        assert exc_info.value.status_code == status.HTTP_409_CONFLICT

    def test_multi_nomination_counts_as_one_album(
        self, group_album_service, sample_group, sample_group_album, sample_user,
        sample_group_service, user_factory, db_session
    ):
        """Two nominations for the same album should count as one selectable album."""
        other = user_factory(email="other@test.com", username="other_user")
        sample_group_service.add_user(sample_group.id, other.id)
        ga2 = GroupAlbum(
            group_id=sample_group.id,
            album_id=sample_group_album.album_id,
            added_by=other.id,
        )
        db_session.add(ga2)
        db_session.commit()

        results = group_album_service.select_daily_albums(sample_group.id, n=1)
        assert len(results) == 1

    def test_multi_nomination_all_marked_selected(
        self, group_album_service, sample_group, sample_group_album, sample_user,
        sample_group_service, user_factory, db_session
    ):
        """Selecting a multiply-nominated album marks ALL nominations as selected."""
        other = user_factory(email="other@test.com", username="other_user")
        sample_group_service.add_user(sample_group.id, other.id)
        ga2 = GroupAlbum(
            group_id=sample_group.id,
            album_id=sample_group_album.album_id,
            added_by=other.id,
        )
        db_session.add(ga2)
        db_session.commit()
        db_session.refresh(ga2)

        group_album_service.select_daily_albums(sample_group.id, n=1)

        db_session.refresh(sample_group_album)
        db_session.refresh(ga2)
        assert sample_group_album.selected_date is not None
        assert ga2.selected_date is not None


class TestGetPendingNominationCount:
    def test_counts_pending_nominations(
        self, group_album_service, sample_group, sample_group_album, sample_user
    ):
        count = group_album_service.get_pending_nomination_count(sample_group.id, sample_user)
        assert count == 1

    def test_excludes_selected_nominations(
        self, group_album_service, sample_group, sample_group_album, sample_user, db_session
    ):
        _mark_selected(db_session, sample_group_album)
        count = group_album_service.get_pending_nomination_count(sample_group.id, sample_user)
        assert count == 0

    def test_deduplicates_multi_nominated_album(
        self, group_album_service, sample_group, sample_group_album, sample_user,
        sample_group_service, user_factory, db_session
    ):
        """Two nominations for the same album should count as 1 pending album."""
        other = user_factory(email="other2@test.com", username="other2")
        sample_group_service.add_user(sample_group.id, other.id)
        ga2 = GroupAlbum(
            group_id=sample_group.id,
            album_id=sample_group_album.album_id,
            added_by=other.id,
        )
        db_session.add(ga2)
        db_session.commit()

        count = group_album_service.get_pending_nomination_count(sample_group.id, sample_user)
        assert count == 1

    def test_non_member_forbidden(self, group_album_service, sample_group, user_factory):
        outsider = user_factory(email="out2@test.com", username="outsider2")
        with pytest.raises(HTTPException) as exc_info:
            group_album_service.get_pending_nomination_count(sample_group.id, outsider)
        assert exc_info.value.status_code == status.HTTP_403_FORBIDDEN

    def test_global_group_counts_all_non_global_nominations(
        self,
        group_album_service,
        sample_group_service,
        global_group,
        sample_group,
        sample_album,
        sample_user,
        db_session,
    ):
        """Global group pool count reflects unspun nominations across all non-global groups."""
        sample_group_service.add_user(global_group.id, sample_user.id)
        ga = GroupAlbum(group_id=sample_group.id, album_id=sample_album.id, added_by=sample_user.id)
        db_session.add(ga)
        db_session.commit()

        count = group_album_service.get_pending_nomination_count(global_group.id, sample_user)
        assert count == 1

    def test_global_group_excludes_already_spun(
        self,
        group_album_service,
        sample_group_service,
        global_group,
        sample_group,
        sample_album,
        sample_user,
        db_session,
    ):
        """Albums already spun in the global group are excluded from the pool count."""
        sample_group_service.add_user(global_group.id, sample_user.id)
        ga = GroupAlbum(group_id=sample_group.id, album_id=sample_album.id, added_by=sample_user.id)
        db_session.add(ga)
        db_session.commit()

        group_album_service.select_daily_albums(global_group.id, n=1)

        count = group_album_service.get_pending_nomination_count(global_group.id, sample_user)
        assert count == 0


class TestTriggerDailySelection:
    def test_selects_when_none_today(
        self, group_album_service, sample_group, sample_group_album, sample_user
    ):
        results = group_album_service.trigger_daily_selection(sample_group.id, sample_user)
        assert len(results) == 1
        assert results[0].selected_date is not None

    def test_idempotent_returns_existing(
        self, group_album_service, sample_group, sample_group_album, sample_user, db_session
    ):
        _mark_selected(db_session, sample_group_album)
        results = group_album_service.trigger_daily_selection(sample_group.id, sample_user)
        assert len(results) == 1
        assert results[0].id == sample_group_album.id

    def test_non_member_forbidden(
        self, group_album_service, sample_group, user_factory
    ):
        outsider = user_factory(email="out@test.com", username="outsider")
        with pytest.raises(HTTPException) as exc_info:
            group_album_service.trigger_daily_selection(sample_group.id, outsider)
        assert exc_info.value.status_code == status.HTTP_403_FORBIDDEN

    def test_not_enough_albums_raises(
        self, group_album_service, sample_group, sample_user
    ):
        with pytest.raises(HTTPException) as exc_info:
            group_album_service.trigger_daily_selection(sample_group.id, sample_user)
        assert exc_info.value.status_code == status.HTTP_409_CONFLICT

    def test_respects_daily_album_count(
        self, group_album_service, sample_group, sample_group_album, sample_user,
        db_session
    ):
        from app.models import Album, GroupSettings

        album2 = Album(spotify_album_id="spotify_2", title="Kid A", artist="Radiohead")
        db_session.add(album2)
        db_session.commit()
        db_session.refresh(album2)
        ga2 = GroupAlbum(group_id=sample_group.id, album_id=album2.id, added_by=sample_user.id)
        db_session.add(ga2)

        settings = db_session.query(GroupSettings).filter_by(group_id=sample_group.id).first()
        settings.daily_album_count = 2
        db_session.commit()

        results = group_album_service.trigger_daily_selection(sample_group.id, sample_user)
        assert len(results) == 2


class TestGroupAlbumStatusLoading:
    """``status`` must stay exact while list queries stop materialising reviews."""

    def _review(self, db_session, user, album, *, is_draft=False, rating=8.0):
        from app.models.review import Review

        review = Review(
            user_id=user.id, album_id=album.id, rating=rating, comment="c", is_draft=is_draft
        )
        db_session.add(review)
        db_session.commit()
        return review

    def test_reviewed_status_without_loading_reviews(
        self, group_album_service, sample_group, sample_group_album, sample_album, sample_user, db_session
    ):
        from sqlalchemy import inspect

        _mark_selected(db_session, sample_group_album)
        self._review(db_session, sample_user, sample_album)
        db_session.expire_all()

        results = group_album_service.get_todays_albums(sample_group.id, sample_user)

        assert results[0].status == "reviewed"
        # The boolean came from the pre-computed EXISTS, not from the review rows.
        assert "reviews" in inspect(results[0].albums).unloaded

    def test_selected_status_when_no_reviews(
        self, group_album_service, sample_group, sample_group_album, sample_user, db_session
    ):
        _mark_selected(db_session, sample_group_album)
        db_session.expire_all()

        results = group_album_service.get_todays_albums(sample_group.id, sample_user)
        assert results[0].status == "selected"

    def test_draft_only_review_still_counts_as_reviewed(
        self, group_album_service, sample_group, sample_group_album, sample_album, sample_user, db_session
    ):
        """Unchanged semantics: any review row marks the album reviewed.

        ``review_count`` counts only published, rated, current-member reviews, so it
        stays 0 here — which is exactly why ``status`` is not derived from it.
        """
        _mark_selected(db_session, sample_group_album)
        self._review(db_session, sample_user, sample_album, is_draft=True)
        db_session.expire_all()

        results = group_album_service.get_todays_albums(sample_group.id, sample_user)
        assert results[0].status == "reviewed"
        assert results[0].review_count == 0

    def test_status_falls_back_to_relationship_without_the_loader(
        self, sample_group_album, sample_album, sample_user, db_session
    ):
        """A row fetched by a query that does not pre-compute the flag still answers."""
        _mark_selected(db_session, sample_group_album)
        self._review(db_session, sample_user, sample_album)
        db_session.expire_all()

        plain = db_session.query(GroupAlbum).filter(GroupAlbum.id == sample_group_album.id).one()
        assert plain.status == "reviewed"

    def test_sql_side_status_filter_matches_python_side(
        self, sample_group_album, sample_album, sample_user, db_session
    ):
        _mark_selected(db_session, sample_group_album)
        self._review(db_session, sample_user, sample_album)
        db_session.expire_all()

        matched = db_session.query(GroupAlbum).filter(GroupAlbum.status == "reviewed").all()
        assert [ga.id for ga in matched] == [sample_group_album.id]
        assert db_session.query(GroupAlbum).filter(GroupAlbum.status == "selected").count() == 0


class TestGetTodaysAlbums:
    def test_returns_todays_selections(
        self, group_album_service, sample_group, sample_group_album, sample_user, db_session
    ):
        _mark_selected(db_session, sample_group_album)
        results = group_album_service.get_todays_albums(sample_group.id, sample_user)
        assert len(results) == 1
        assert results[0].id == sample_group_album.id

    def test_excludes_unselected(
        self, group_album_service, sample_group, sample_group_album, sample_user
    ):
        results = group_album_service.get_todays_albums(sample_group.id, sample_user)
        assert results == []

    def test_non_member_forbidden(
        self, group_album_service, sample_group, user_factory
    ):
        outsider = user_factory(email="out@test.com", username="outsider")
        with pytest.raises(HTTPException) as exc_info:
            group_album_service.get_todays_albums(sample_group.id, outsider)
        assert exc_info.value.status_code == status.HTTP_403_FORBIDDEN

    def test_returns_previous_draw_on_non_scheduled_day(
        self, group_album_service, sample_group, sample_group_album, sample_user, db_session
    ):
        """On a non-draw day, returns albums from the most recent scheduled draw date."""
        from datetime import date

        from app.models.group_settings import GroupSettings

        # Set group to Wednesday-only
        settings = db_session.query(GroupSettings).filter(
            GroupSettings.group_id == sample_group.id
        ).first()
        settings.selection_days = [2]
        db_session.commit()

        # Mark the album selected on a specific Wednesday (Jan 7, 2026 noon UTC)
        wednesday_ts = datetime(2026, 1, 7, 12, 0, 0, tzinfo=timezone.utc)
        sample_group_album.selected_date = wednesday_ts
        db_session.commit()

        # Now query from Thursday — should still return Wednesday's album
        thursday = date(2026, 1, 8)
        assert thursday.isoweekday() == 4
        with patch("app.services.group_album_service.group_today", return_value=thursday):
            results = group_album_service.get_todays_albums(sample_group.id, sample_user)

        assert len(results) == 1
        assert results[0].id == sample_group_album.id

    def test_returns_empty_when_most_recent_draw_failed(
        self, group_album_service, sample_group, sample_group_album, sample_user, db_session
    ):
        """If the most recent scheduled draw day had no successful draw, returns []."""
        from datetime import date

        from app.models.group_settings import GroupSettings

        # Set group to Wednesday-only; do NOT run any selection
        settings = db_session.query(GroupSettings).filter(
            GroupSettings.group_id == sample_group.id
        ).first()
        settings.selection_days = [2]
        db_session.commit()

        # Query on Thursday with no prior Wednesday selection (pool exhausted / never ran)
        thursday = date(2026, 1, 8)
        with patch("app.services.group_album_service.group_today", return_value=thursday):
            results = group_album_service.get_todays_albums(sample_group.id, sample_user)

        assert results == []

    def test_returns_most_recent_actual_draw_after_schedule_change(
        self, group_album_service, sample_group, sample_group_album, sample_user, db_session
    ):
        """After a schedule update, shows the most recent actual draw even if it's now off-schedule."""
        from datetime import date

        from app.models.group_settings import GroupSettings

        # Update group to Monday-only after albums were already drawn on Friday
        settings = db_session.query(GroupSettings).filter(
            GroupSettings.group_id == sample_group.id
        ).first()
        settings.selection_days = [0]
        db_session.commit()

        # Albums were drawn on Friday 2026-01-09 (under the old daily schedule)
        friday_ts = datetime(2026, 1, 9, 12, 0, 0, tzinfo=timezone.utc)
        sample_group_album.selected_date = friday_ts
        db_session.commit()

        # Query on Saturday 2026-01-10 — last Monday (Jan 5) is the most recent scheduled day,
        # but Friday's draw (Jan 9) is more recent and should take precedence.
        saturday = date(2026, 1, 10)
        assert saturday.isoweekday() == 6
        with patch("app.services.group_album_service.group_today", return_value=saturday):
            results = group_album_service.get_todays_albums(sample_group.id, sample_user)

        assert len(results) == 1
        assert results[0].id == sample_group_album.id


# ==================== GUESSING ====================


class TestCheckGuess:
    def test_correct_guess(
        self,
        group_album_service,
        sample_group,
        sample_group_album,
        sample_user,
        sample_group_service,
        user_factory,
        db_session,
    ):
        other = user_factory(email="other@test.com", username="other_user")
        sample_group_service.add_user(sample_group.id, other.id)
        _mark_selected(db_session, sample_group_album)

        # other guesses sample_user (the actual nominator)
        result = group_album_service.check_guess(
            sample_group.id,
            sample_group_album.id,
            other,
            NominationGuessCreate(guessed_user_id=sample_user.id),
        )

        assert result.correct is True
        assert sample_user.id in result.nominator_user_ids
        assert sample_user.username in result.nominator_usernames
        assert result.guess.guessing_user_id == other.id

    def test_incorrect_guess(
        self,
        group_album_service,
        sample_group,
        sample_group_album,
        sample_user,
        sample_group_service,
        user_factory,
        db_session,
    ):
        other = user_factory(email="other@test.com", username="other_user")
        third = user_factory(email="third@test.com", username="third_user")
        sample_group_service.add_user(sample_group.id, other.id)
        sample_group_service.add_user(sample_group.id, third.id)
        _mark_selected(db_session, sample_group_album)

        result = group_album_service.check_guess(
            sample_group.id,
            sample_group_album.id,
            other,
            NominationGuessCreate(guessed_user_id=third.id),  # wrong guess
        )

        assert result.correct is False
        assert sample_user.id in result.nominator_user_ids  # actual nominator revealed anyway

    def test_correct_guess_for_co_nominator(
        self,
        group_album_service,
        sample_group,
        sample_group_album,
        sample_user,
        sample_group_service,
        user_factory,
        db_session,
    ):
        """Guessing any co-nominator of a multiply-nominated album should be correct."""
        other = user_factory(email="other@test.com", username="other_user")
        guesser = user_factory(email="guesser@test.com", username="guesser")
        sample_group_service.add_user(sample_group.id, other.id)
        sample_group_service.add_user(sample_group.id, guesser.id)

        # other also nominates the same album
        co_nomination = GroupAlbum(
            group_id=sample_group.id,
            album_id=sample_group_album.album_id,
            added_by=other.id,
        )
        db_session.add(co_nomination)
        db_session.commit()

        # Mark both as selected
        _mark_selected(db_session, sample_group_album)
        co_nomination.selected_date = sample_group_album.selected_date
        db_session.commit()

        # Guessing the co-nominator should be correct
        result = group_album_service.check_guess(
            sample_group.id,
            sample_group_album.id,
            guesser,
            NominationGuessCreate(guessed_user_id=other.id),
        )

        assert result.correct is True
        assert other.id in result.nominator_user_ids
        assert sample_user.id in result.nominator_user_ids

    def test_not_selected_raises(
        self,
        group_album_service,
        sample_group,
        sample_group_album,
        sample_user,
        sample_group_service,
        user_factory,
    ):
        other = user_factory(email="other@test.com", username="other_user")
        sample_group_service.add_user(sample_group.id, other.id)
        with pytest.raises(HTTPException) as exc_info:
            group_album_service.check_guess(
                sample_group.id,
                sample_group_album.id,
                other,
                NominationGuessCreate(guessed_user_id=sample_user.id),
            )
        assert exc_info.value.status_code == status.HTTP_409_CONFLICT

    def test_self_guess_forbidden(
        self,
        group_album_service,
        sample_group,
        sample_group_album,
        sample_user,
        db_session,
    ):
        _mark_selected(db_session, sample_group_album)
        with pytest.raises(HTTPException) as exc_info:
            group_album_service.check_guess(
                sample_group.id,
                sample_group_album.id,
                sample_user,
                NominationGuessCreate(guessed_user_id=sample_user.id),
            )
        assert exc_info.value.status_code == status.HTTP_403_FORBIDDEN

    def test_duplicate_guess_conflict(
        self,
        group_album_service,
        sample_group,
        sample_group_album,
        sample_user,
        sample_group_service,
        user_factory,
        db_session,
    ):
        other = user_factory(email="other@test.com", username="other_user")
        sample_group_service.add_user(sample_group.id, other.id)
        _mark_selected(db_session, sample_group_album)

        group_album_service.check_guess(
            sample_group.id,
            sample_group_album.id,
            other,
            NominationGuessCreate(guessed_user_id=sample_user.id),
        )
        with pytest.raises(HTTPException) as exc_info:
            group_album_service.check_guess(
                sample_group.id,
                sample_group_album.id,
                other,
                NominationGuessCreate(guessed_user_id=sample_user.id),
            )
        assert exc_info.value.status_code == status.HTTP_409_CONFLICT

    def test_non_member_forbidden(
        self,
        group_album_service,
        sample_group,
        sample_group_album,
        sample_user,
        user_factory,
        db_session,
    ):
        outsider = user_factory(email="out@test.com", username="outsider")
        _mark_selected(db_session, sample_group_album)
        with pytest.raises(HTTPException) as exc_info:
            group_album_service.check_guess(
                sample_group.id,
                sample_group_album.id,
                outsider,
                NominationGuessCreate(guessed_user_id=sample_user.id),
            )
        assert exc_info.value.status_code == status.HTTP_403_FORBIDDEN


class TestGetMyGuess:
    def test_get_my_guess_success(
        self,
        group_album_service,
        sample_group,
        sample_group_album,
        sample_user,
        sample_group_service,
        user_factory,
        db_session,
    ):
        other = user_factory(email="other@test.com", username="other_user")
        sample_group_service.add_user(sample_group.id, other.id)
        _mark_selected(db_session, sample_group_album)
        group_album_service.check_guess(
            sample_group.id,
            sample_group_album.id,
            other,
            NominationGuessCreate(guessed_user_id=sample_user.id),
        )

        result = group_album_service.get_my_guess(sample_group.id, sample_group_album.id, other)
        assert result.guess.guessing_user_id == other.id
        assert result.correct is True
        assert sample_user.id in result.nominator_user_ids
        assert sample_user.username in result.nominator_usernames

    def test_get_my_guess_not_found(
        self, group_album_service, sample_group, sample_group_album, sample_user
    ):
        with pytest.raises(HTTPException) as exc_info:
            group_album_service.get_my_guess(
                sample_group.id, sample_group_album.id, sample_user
            )
        assert exc_info.value.status_code == status.HTTP_404_NOT_FOUND

    def test_non_member_forbidden(
        self, group_album_service, sample_group, sample_group_album, user_factory
    ):
        outsider = user_factory(email="out@test.com", username="outsider")
        with pytest.raises(HTTPException) as exc_info:
            group_album_service.get_my_guess(
                sample_group.id, sample_group_album.id, outsider
            )
        assert exc_info.value.status_code == status.HTTP_403_FORBIDDEN


# ==================== BATCH GUESSES ====================


class TestGetMyGuessesForGroup:
    def test_returns_guesses_for_group(
        self,
        group_album_service,
        sample_group,
        sample_group_album,
        sample_user,
        sample_group_service,
        user_factory,
        db_session,
    ):
        other = user_factory(email="other@test.com", username="other_user")
        sample_group_service.add_user(sample_group.id, other.id)
        _mark_selected(db_session, sample_group_album)
        group_album_service.check_guess(
            sample_group.id,
            sample_group_album.id,
            other,
            NominationGuessCreate(guessed_user_id=sample_user.id),
        )

        results = group_album_service.get_my_guesses_for_group(sample_group.id, other.id)
        assert len(results) == 1
        assert results[0].guess.guessing_user_id == other.id
        assert results[0].correct is True
        assert sample_user.username in results[0].nominator_usernames

    def test_excludes_other_users_guesses(
        self,
        group_album_service,
        sample_group,
        sample_group_album,
        sample_user,
        sample_group_service,
        user_factory,
        db_session,
    ):
        other = user_factory(email="other@test.com", username="other_user")
        third = user_factory(email="third@test.com", username="third_user")
        sample_group_service.add_user(sample_group.id, other.id)
        sample_group_service.add_user(sample_group.id, third.id)
        _mark_selected(db_session, sample_group_album)
        group_album_service.check_guess(
            sample_group.id,
            sample_group_album.id,
            other,
            NominationGuessCreate(guessed_user_id=sample_user.id),
        )

        results = group_album_service.get_my_guesses_for_group(sample_group.id, third.id)
        assert results == []

    def test_empty_when_no_albums(
        self, group_album_service, sample_group, sample_user
    ):
        results = group_album_service.get_my_guesses_for_group(sample_group.id, sample_user.id)
        assert results == []

    def test_empty_when_no_guesses(
        self, group_album_service, sample_group, sample_group_album, sample_user
    ):
        results = group_album_service.get_my_guesses_for_group(sample_group.id, sample_user.id)
        assert results == []


# ==================== GUESS OPTIONS ====================


class TestGetGuessOptions:
    def test_returns_all_members_when_under_cap(
        self,
        group_album_service,
        sample_group,
        sample_group_album,
        sample_user,
        sample_group_service,
        user_factory,
        db_session,
    ):
        other = user_factory(email="other@test.com", username="other_user")
        sample_group_service.add_user(sample_group.id, other.id)
        _nominate(db_session, sample_group.id, other)

        result = group_album_service.get_guess_options(
            sample_group.id, sample_group_album.id, other
        )
        option_ids = {o.user_id for o in result.options}
        # Both members present (group has 2; default cap is 5)
        assert sample_user.id in option_ids
        assert other.id in option_ids

    def test_nominator_always_included_when_capped(
        self,
        group_album_service,
        sample_group,
        sample_group_album,
        sample_user,
        sample_group_service,
        user_factory,
        db_session,
    ):
        """With a cap of 2, the nominator must be in the pool even when there are many members."""
        # Add 4 extra members so total = 5 (> cap of 2)
        extras = [
            user_factory(email=f"extra{i}@test.com", username=f"extra{i}") for i in range(4)
        ]
        for u in extras:
            sample_group_service.add_user(sample_group.id, u.id)
            _nominate(db_session, sample_group.id, u)

        # Force cap to 2 on the group settings
        settings = db_session.query(GroupSettings).filter_by(group_id=sample_group.id).first()
        settings.guess_user_cap = 2
        db_session.commit()

        result = group_album_service.get_guess_options(
            sample_group.id, sample_group_album.id, extras[0]
        )
        assert len(result.options) == 2
        option_ids = {o.user_id for o in result.options}
        # sample_user is the nominator — must always be included
        assert sample_user.id in option_ids

    def test_pool_is_deterministic(
        self,
        group_album_service,
        sample_group,
        sample_group_album,
        sample_user,
        sample_group_service,
        user_factory,
        db_session,
    ):
        """Two different callers receive identical option sets."""
        other = user_factory(email="other@test.com", username="other_user")
        third = user_factory(email="third@test.com", username="third_user")
        sample_group_service.add_user(sample_group.id, other.id)
        sample_group_service.add_user(sample_group.id, third.id)
        _nominate(db_session, sample_group.id, other)
        _nominate(db_session, sample_group.id, third)

        settings = db_session.query(GroupSettings).filter_by(group_id=sample_group.id).first()
        settings.guess_user_cap = 2
        db_session.commit()

        result_a = group_album_service.get_guess_options(sample_group.id, sample_group_album.id, other)
        result_b = group_album_service.get_guess_options(sample_group.id, sample_group_album.id, third)
        assert {o.user_id for o in result_a.options} == {o.user_id for o in result_b.options}

    def test_order_is_deterministic_across_callers(
        self,
        group_album_service,
        sample_group,
        sample_group_album,
        sample_group_service,
        user_factory,
        db_session,
    ):
        """Every member sees the options in the same order for a given album."""
        others = [
            user_factory(email=f"member{i}@test.com", username=f"member{i}") for i in range(4)
        ]
        for u in others:
            sample_group_service.add_user(sample_group.id, u.id)
            _nominate(db_session, sample_group.id, u)

        result_a = group_album_service.get_guess_options(
            sample_group.id, sample_group_album.id, others[0]
        )
        result_b = group_album_service.get_guess_options(
            sample_group.id, sample_group_album.id, others[1]
        )
        assert [o.user_id for o in result_a.options] == [o.user_id for o in result_b.options]

    def test_nominator_not_always_first(
        self,
        group_album_service,
        sample_group,
        sample_group_album,
        sample_user,
        sample_group_service,
        user_factory,
        db_session,
    ):
        """The nominator's position is shuffled rather than pinned to the front.

        ``sample_user`` is the nominator of ``sample_group_album``. Across a spread of
        albums (each seeding a different shuffle) the nominator should not land first
        every time, and every option must still be present exactly once.
        """
        others = [
            user_factory(email=f"shuf{i}@test.com", username=f"shuf{i}") for i in range(4)
        ]
        for u in others:
            sample_group_service.add_user(sample_group.id, u.id)
            _nominate(db_session, sample_group.id, u)

        # Build several group albums all nominated by sample_user; each has a distinct
        # album_id, so each seeds a different presentation order.
        first_positions = []
        for i in range(12):
            album = Album(
                spotify_album_id=f"shuffle-album-{i}",
                title=f"Shuffle {i}",
                artist="Artist",
            )
            db_session.add(album)
            db_session.flush()
            ga = GroupAlbum(
                group_id=sample_group.id,
                album_id=album.id,
                added_by=sample_user.id,
                selected_date=datetime.now(tz=timezone.utc),
            )
            db_session.add(ga)
            db_session.flush()

            result = group_album_service.get_guess_options(sample_group.id, ga.id, others[0])
            option_ids = [o.user_id for o in result.options]
            # Full membership fits under the default cap, so everyone is present once.
            assert sorted(option_ids) == sorted(
                [sample_user.id] + [u.id for u in others]
            )
            first_positions.append(option_ids[0])

        # The nominator should not be first for every single album.
        assert any(first != sample_user.id for first in first_positions)

    def test_filler_members_rotate_across_albums(
        self,
        group_album_service,
        sample_group,
        sample_user,
        sample_group_service,
        user_factory,
        db_session,
    ):
        """Non-nominator slots are not always filled by the same (lowest-id) members.

        Regression for #196: fillers were taken in user_id order, so the founding members
        appeared in every pool and a later-joining nominator stood out as the odd one.
        Here the nominator joined last; across many albums, every other member should
        turn up as a filler at some point, not just the ``cap - 1`` lowest ids.
        """
        early = [user_factory(email=f"early{i}@test.com", username=f"early{i}") for i in range(5)]
        for u in early:
            sample_group_service.add_user(sample_group.id, u.id)
        for u in [sample_user, *early]:
            _nominate(db_session, sample_group.id, u)
        late_nominator = user_factory(email="late@test.com", username="late_nominator")
        sample_group_service.add_user(sample_group.id, late_nominator.id)

        settings = db_session.query(GroupSettings).filter_by(group_id=sample_group.id).first()
        settings.guess_user_cap = 4
        db_session.commit()

        non_nominator_ids = {sample_user.id} | {u.id for u in early}
        seen_fillers: set[int] = set()
        for i in range(20):
            album = Album(spotify_album_id=f"rotate-album-{i}", title=f"Rotate {i}", artist="Artist")
            db_session.add(album)
            db_session.flush()
            ga = GroupAlbum(
                group_id=sample_group.id,
                album_id=album.id,
                added_by=late_nominator.id,
                selected_date=datetime.now(tz=timezone.utc),
            )
            db_session.add(ga)
            db_session.flush()

            result = group_album_service.get_guess_options(sample_group.id, ga.id, early[0])
            option_ids = [o.user_id for o in result.options]
            assert len(option_ids) == 4
            assert len(set(option_ids)) == 4
            assert late_nominator.id in option_ids
            seen_fillers |= set(option_ids) - {late_nominator.id}

        assert seen_fillers == non_nominator_ids

    def test_members_without_outstanding_nominations_excluded(
        self,
        group_album_service,
        sample_group,
        sample_group_album,
        sample_user,
        sample_group_service,
        user_factory,
        db_session,
    ):
        """Regression for #209: fillers must be members who could have nominated the album.

        Members who never nominated were offered as options, so the one real nominator
        among them was obvious. They are left out even when that leaves the pool short
        of the cap.
        """
        active = user_factory(email="active@test.com", username="active")
        idle = [user_factory(email=f"idle{i}@test.com", username=f"idle{i}") for i in range(3)]
        for u in [active, *idle]:
            sample_group_service.add_user(sample_group.id, u.id)
        _nominate(db_session, sample_group.id, active)

        result = group_album_service.get_guess_options(
            sample_group.id, sample_group_album.id, active
        )
        assert {o.user_id for o in result.options} == {sample_user.id, active.id}

    def _draw_time_setup(
        self, db_session, sample_group, sample_group_album, sample_group_service, user_factory
    ):
        """Draw ``sample_group_album`` five days ago and give members nominations around it.

        Returns the members by name. ``pending``, ``same_draw`` and ``later_draw`` had a
        nomination outstanding at the draw; ``earlier_draw`` (already drawn) and
        ``after_draw`` (made later) nominated at another time; ``idle`` never did.
        """
        drawn_at = datetime.now(tz=timezone.utc) - timedelta(days=5)
        sample_group_album.selected_date = drawn_at
        db_session.commit()

        names = ["pending", "same_draw", "later_draw", "earlier_draw", "after_draw", "idle"]
        users = {n: user_factory(email=f"{n}@test.com", username=n) for n in names}
        for u in users.values():
            sample_group_service.add_user(sample_group.id, u.id)

        before = drawn_at - timedelta(days=1)
        group_id = sample_group.id
        _nominate(db_session, group_id, users["pending"], added_at=before)
        _nominate(db_session, group_id, users["same_draw"], added_at=before, selected_date=drawn_at)
        _nominate(
            db_session,
            group_id,
            users["later_draw"],
            added_at=before,
            selected_date=drawn_at + timedelta(days=1),
        )
        _nominate(
            db_session,
            group_id,
            users["earlier_draw"],
            added_at=before - timedelta(days=1),
            selected_date=before,
        )
        _nominate(db_session, group_id, users["after_draw"], added_at=drawn_at + timedelta(days=1))
        return users

    def _set_cap(self, db_session, group_id: int, cap: int):
        settings = db_session.query(GroupSettings).filter_by(group_id=group_id).first()
        settings.guess_user_cap = cap
        db_session.commit()

    def test_outstanding_nominators_take_priority(
        self,
        group_album_service,
        sample_group,
        sample_group_album,
        sample_user,
        sample_group_service,
        user_factory,
        db_session,
    ):
        """Members whose nomination was outstanding at the draw fill slots first.

        Drawn before it, or made after it, does not make a nomination outstanding;
        still pending, or drawn in the same or a later draw, does. Fixing this at the
        draw keeps the pool stable however the nomination pool changes afterwards.
        """
        users = self._draw_time_setup(
            db_session, sample_group, sample_group_album, sample_group_service, user_factory
        )
        self._set_cap(db_session, sample_group.id, 4)

        result = group_album_service.get_guess_options(
            sample_group.id, sample_group_album.id, users["pending"]
        )
        assert {o.user_id for o in result.options} == {
            sample_user.id,
            users["pending"].id,
            users["same_draw"].id,
            users["later_draw"].id,
        }

    def test_past_nominators_fill_remaining_slots(
        self,
        group_album_service,
        sample_group,
        sample_group_album,
        sample_user,
        sample_group_service,
        user_factory,
        db_session,
    ):
        """Anyone who has nominated in the group fills slots left over; never-nominators do not."""
        users = self._draw_time_setup(
            db_session, sample_group, sample_group_album, sample_group_service, user_factory
        )
        self._set_cap(db_session, sample_group.id, 10)

        result = group_album_service.get_guess_options(
            sample_group.id, sample_group_album.id, users["pending"]
        )
        assert {o.user_id for o in result.options} == {sample_user.id} | {
            u.id for name, u in users.items() if name != "idle"
        }

    def test_global_group_fillers_from_other_group_nominations(
        self,
        group_album_service,
        global_group,
        sample_group,
        sample_album,
        sample_user,
        user_factory,
        db_session,
    ):
        """The global group draws from every other group's nominations, so those count."""
        from app.models.group import group_members

        settings = db_session.query(GroupSettings).filter_by(group_id=global_group.id).first()
        settings.allow_guessing = True
        active = user_factory(email="gactive@test.com", username="gactive")
        idle = user_factory(email="gidle@test.com", username="gidle")
        for u in [sample_user, active, idle]:
            db_session.execute(
                group_members.insert().values(group_id=global_group.id, user_id=u.id)
            )
        db_session.commit()
        _nominate(db_session, sample_group.id, active)

        ga = GroupAlbum(
            group_id=global_group.id,
            album_id=sample_album.id,
            added_by=sample_user.id,
            selected_date=datetime.now(tz=timezone.utc),
        )
        db_session.add(ga)
        db_session.commit()

        result = group_album_service.get_guess_options(global_group.id, ga.id, active)
        assert {o.user_id for o in result.options} == {sample_user.id, active.id}

    def test_non_member_forbidden(
        self,
        group_album_service,
        sample_group,
        sample_group_album,
        user_factory,
    ):
        outsider = user_factory(email="out@test.com", username="outsider")
        with pytest.raises(HTTPException) as exc_info:
            group_album_service.get_guess_options(sample_group.id, sample_group_album.id, outsider)
        assert exc_info.value.status_code == status.HTTP_403_FORBIDDEN


# ==================== GLOBAL GROUP SELECTION ====================


def _make_album(db_session, spotify_id: str, title: str) -> Album:
    album = Album(spotify_album_id=spotify_id, title=title, artist="Test Artist")
    db_session.add(album)
    db_session.commit()
    db_session.refresh(album)
    return album


class TestGlobalGroupSelection:
    def test_global_group_samples_from_all_nominations(
        self,
        db_session,
        group_album_service,
        global_group,
        sample_group,
        sample_album,
        sample_user,
    ):
        """Global group selection pulls from nominations in other groups."""
        ga = GroupAlbum(group_id=sample_group.id, album_id=sample_album.id, added_by=sample_user.id)
        db_session.add(ga)
        db_session.commit()

        results = group_album_service.select_daily_albums(global_group.id, n=1)

        assert len(results) == 1
        assert results[0].album_id == sample_album.id
        assert results[0].group_id == global_group.id
        assert results[0].selected_date is not None

    def test_global_group_excludes_already_spun(
        self,
        db_session,
        group_album_service,
        global_group,
        sample_group,
        sample_album,
        sample_user,
    ):
        """Albums already spun in the global group are not re-selected on a subsequent day."""
        ga = GroupAlbum(group_id=sample_group.id, album_id=sample_album.id, added_by=sample_user.id)
        db_session.add(ga)
        db_session.commit()

        group_album_service.select_daily_albums(global_group.id, n=1)

        # Backdate the selection to yesterday so the idempotency guard does not fire,
        # letting us verify the cross-day exclusion logic independently.
        yesterday = datetime.now(tz=timezone.utc) - timedelta(days=1)
        global_ga = db_session.query(GroupAlbum).filter(GroupAlbum.group_id == global_group.id).first()
        global_ga.selected_date = yesterday
        db_session.commit()

        with pytest.raises(HTTPException) as exc_info:
            group_album_service.select_daily_albums(global_group.id, n=1)
        assert exc_info.value.status_code == status.HTTP_409_CONFLICT

    def test_global_group_pools_across_multiple_groups(
        self,
        db_session,
        group_album_service,
        global_group,
        sample_group,
        sample_album,
        sample_user,
        group_factory,
    ):
        """Nominations from different groups are all eligible."""
        album2 = _make_album(db_session, "spot_2", "Kid A")

        other_group = group_factory(name="other-group")
        ga1 = GroupAlbum(group_id=sample_group.id, album_id=sample_album.id, added_by=sample_user.id)
        ga2 = GroupAlbum(group_id=other_group.id, album_id=album2.id, added_by=sample_user.id)
        db_session.add_all([ga1, ga2])
        db_session.commit()

        results = group_album_service.select_daily_albums(global_group.id, n=2)
        selected_album_ids = {r.album_id for r in results}
        assert selected_album_ids == {sample_album.id, album2.id}


# ==================== CHAOS MODE ====================


def _enable_chaos(db_session, group):
    settings = db_session.query(GroupSettings).filter_by(group_id=group.id).first()
    settings.chaos_mode = True
    db_session.commit()


def _make_unrelated_album(db_session, spotify_id="chaos_spot_1", title="Chaos Album") -> Album:
    album = Album(spotify_album_id=spotify_id, title=title, artist="Mystery Artist")
    db_session.add(album)
    db_session.commit()
    db_session.refresh(album)
    return album


class TestChaosSelection:
    def test_chaos_album_marked_as_chaos(
        self, group_album_service, sample_group, sample_group_album, db_session
    ):
        """When chaos fires, the resulting GroupAlbum has is_chaos_selection=True."""
        _enable_chaos(db_session, sample_group)
        chaos_album = _make_unrelated_album(db_session)

        # Force all slots to be chaos
        with patch("app.services.group_album_service.random.random", return_value=0.0):
            results = group_album_service.select_daily_albums(sample_group.id, n=1)

        assert len(results) == 1
        assert results[0].is_chaos_selection is True
        assert results[0].album_id == chaos_album.id
        assert results[0].added_by is None

    def test_chaos_album_excluded_from_pool_on_next_run(
        self, group_album_service, sample_group, sample_group_album, db_session
    ):
        """A chaos-selected album is not re-eligible in subsequent selections."""
        _enable_chaos(db_session, sample_group)
        _make_unrelated_album(db_session)

        with patch("app.services.group_album_service.random.random", return_value=0.0):
            group_album_service.select_daily_albums(sample_group.id, n=1)

        # The group now has both the nominated album and the chaos album.
        # No unrelated albums remain in the global pool.
        # Advance to the next day so the idempotency check doesn't return yesterday's pick.
        from datetime import date

        next_day = date(2099, 1, 2)
        with (
            patch("app.services.group_album_service.random.random", return_value=0.0),
            patch(
                "app.services.group_album_service.group_today",
                return_value=next_day,
            ),
        ):
            # Only the nominated album is unselected — chaos has nothing to pull from,
            # so it falls back to normal selection.
            results = group_album_service.select_daily_albums(sample_group.id, n=1)

        assert len(results) == 1
        assert results[0].is_chaos_selection is False

    def test_no_chaos_when_probability_not_hit(
        self, group_album_service, sample_group, sample_group_album, db_session
    ):
        """When random.random always returns above the chaos threshold, only normal picks happen."""
        _enable_chaos(db_session, sample_group)
        _make_unrelated_album(db_session)

        with patch("app.services.group_album_service.random.random", return_value=1.0):
            results = group_album_service.select_daily_albums(sample_group.id, n=1)

        assert len(results) == 1
        assert results[0].is_chaos_selection is False
        assert results[0].album_id == sample_group_album.album_id

    def test_chaos_mode_off_uses_normal_selection(
        self, group_album_service, sample_group, sample_group_album, db_session
    ):
        """With chaos_mode disabled, random.random=0.0 has no effect — normal selection runs."""
        _make_unrelated_album(db_session)

        with patch("app.services.group_album_service.random.random", return_value=0.0):
            results = group_album_service.select_daily_albums(sample_group.id, n=1)

        assert len(results) == 1
        assert results[0].is_chaos_selection is False

    def test_mixed_chaos_and_normal_slots(
        self, group_album_service, sample_group, sample_group_album, db_session
    ):
        """n=2 with chaos on first slot and normal on second produces one of each."""
        _enable_chaos(db_session, sample_group)
        chaos_album = _make_unrelated_album(db_session)

        album2 = Album(spotify_album_id="spot_2", title="Second Album", artist="Band")
        db_session.add(album2)
        db_session.commit()
        db_session.refresh(album2)
        from app.models import GroupAlbum as GA
        ga2 = GA(group_id=sample_group.id, album_id=album2.id, added_by=sample_group_album.added_by)
        db_session.add(ga2)
        db_session.commit()

        # First call: chaos; second call: normal
        call_count = [0]

        def alternating_random():
            call_count[0] += 1
            return 0.0 if call_count[0] == 1 else 1.0

        with patch("app.services.group_album_service.random.random", side_effect=alternating_random):
            results = group_album_service.select_daily_albums(sample_group.id, n=2)

        assert len(results) == 2
        chaos_results = [r for r in results if r.is_chaos_selection]
        normal_results = [r for r in results if not r.is_chaos_selection]
        assert len(chaos_results) == 1
        assert len(normal_results) == 1
        assert chaos_results[0].album_id == chaos_album.id


class TestChaosGuess:
    def _make_chaos_group_album(self, db_session, group, album) -> GroupAlbum:
        """Insert a chaos-selected GroupAlbum (no nominator)."""
        ga = GroupAlbum(
            group_id=group.id,
            album_id=album.id,
            added_by=None,
            selected_date=datetime.now(tz=timezone.utc),
            is_chaos_selection=True,
        )
        db_session.add(ga)
        db_session.commit()
        db_session.refresh(ga)
        return ga

    def test_chaos_guess_correct_for_chaos_album(
        self, group_album_service, sample_group, sample_user, db_session
    ):
        chaos_album = _make_unrelated_album(db_session)
        chaos_ga = self._make_chaos_group_album(db_session, sample_group, chaos_album)

        result = group_album_service.check_guess(
            sample_group.id,
            chaos_ga.id,
            sample_user,
            NominationGuessCreate(guessed_user_id=None),
        )

        assert result.correct is True
        assert result.is_chaos_selection is True
        assert result.nominator_user_ids == []
        assert result.nominator_usernames == []
        assert result.guess.guessed_user_id is None

    def test_chaos_guess_incorrect_for_normal_album(
        self,
        group_album_service,
        sample_group,
        sample_group_album,
        sample_user,
        sample_group_service,
        user_factory,
        db_session,
    ):
        other = user_factory(email="other@test.com", username="other_user")
        sample_group_service.add_user(sample_group.id, other.id)
        _mark_selected(db_session, sample_group_album)

        result = group_album_service.check_guess(
            sample_group.id,
            sample_group_album.id,
            other,
            NominationGuessCreate(guessed_user_id=None),
        )

        assert result.correct is False
        assert result.is_chaos_selection is False
        assert sample_user.id in result.nominator_user_ids

    def test_user_guess_incorrect_for_chaos_album(
        self, group_album_service, sample_group, sample_user, user_factory, sample_group_service, db_session
    ):
        other = user_factory(email="other@test.com", username="other_user")
        sample_group_service.add_user(sample_group.id, other.id)

        chaos_album = _make_unrelated_album(db_session)
        chaos_ga = self._make_chaos_group_album(db_session, sample_group, chaos_album)

        result = group_album_service.check_guess(
            sample_group.id,
            chaos_ga.id,
            other,
            NominationGuessCreate(guessed_user_id=sample_user.id),
        )

        assert result.correct is False
        assert result.is_chaos_selection is True

    def test_normal_guess_returns_is_chaos_false(
        self,
        group_album_service,
        sample_group,
        sample_group_album,
        sample_user,
        sample_group_service,
        user_factory,
        db_session,
    ):
        other = user_factory(email="other@test.com", username="other_user")
        sample_group_service.add_user(sample_group.id, other.id)
        _mark_selected(db_session, sample_group_album)

        result = group_album_service.check_guess(
            sample_group.id,
            sample_group_album.id,
            other,
            NominationGuessCreate(guessed_user_id=sample_user.id),
        )

        assert result.is_chaos_selection is False


class TestChaosGuessOptions:
    def test_has_chaos_option_when_chaos_mode_enabled(
        self, group_album_service, sample_group, sample_group_album, sample_user, db_session
    ):
        _enable_chaos(db_session, sample_group)
        result = group_album_service.get_guess_options(
            sample_group.id, sample_group_album.id, sample_user
        )
        assert result.has_chaos_option is True

    def test_no_chaos_option_when_chaos_mode_disabled(
        self, group_album_service, sample_group, sample_group_album, sample_user
    ):
        result = group_album_service.get_guess_options(
            sample_group.id, sample_group_album.id, sample_user
        )
        assert result.has_chaos_option is False


# ==================== SELECTION SCHEDULE ====================


class TestSelectionSchedule:
    """Tests for timezone-aware, day-of-week selection scheduling."""

    def _set_selection_days(self, db_session, sample_group, days: list[int]):
        """Update the group's selection_days setting directly."""
        from app.models.group_settings import GroupSettings
        settings = db_session.query(GroupSettings).filter(
            GroupSettings.group_id == sample_group.id
        ).first()
        settings.selection_days = days
        db_session.commit()

    def test_skips_selection_on_unscheduled_day(
        self, group_album_service, sample_group, sample_group_album, db_session
    ):
        """When today is not in selection_days, select_daily_albums returns [] without selecting."""
        from datetime import date
        # Set group to Wednesday-only (weekday index 2)
        self._set_selection_days(db_session, sample_group, [2])
        # Patch group_today to return a Monday (isoweekday=1 → index 0)
        monday = date(2026, 1, 5)
        assert monday.isoweekday() == 1
        with patch("app.services.group_album_service.group_today", return_value=monday):
            result = group_album_service.select_daily_albums(sample_group.id, n=1)
        assert result == []
        db_session.refresh(sample_group_album)
        assert sample_group_album.selected_date is None

    def test_selects_on_scheduled_day(
        self, group_album_service, sample_group, sample_group_album, db_session
    ):
        """When today is in selection_days, selection proceeds normally."""
        from datetime import date
        # Set group to Wednesday-only (weekday index 2)
        self._set_selection_days(db_session, sample_group, [2])
        # Patch group_today to return a Wednesday (isoweekday=3 → index 2)
        wednesday = date(2026, 1, 7)
        assert wednesday.isoweekday() == 3
        with patch("app.services.group_album_service.group_today", return_value=wednesday):
            result = group_album_service.select_daily_albums(sample_group.id, n=1)
        assert len(result) == 1
        assert result[0].selected_date is not None

    def test_bypass_schedule_selects_on_unscheduled_day(
        self, group_album_service, sample_group, sample_group_album, db_session
    ):
        """bypass_schedule=True overrides the day-of-week check (used by manual triggers)."""
        from datetime import date
        self._set_selection_days(db_session, sample_group, [2])  # Wednesday only
        monday = date(2026, 1, 5)
        with patch("app.services.group_album_service.group_today", return_value=monday):
            result = group_album_service.select_daily_albums(
                sample_group.id, n=1, bypass_schedule=True
            )
        assert len(result) == 1
        assert result[0].selected_date is not None

    def test_all_days_selected_by_default(
        self, group_album_service, sample_group, sample_group_album
    ):
        """Default selection_days=[0..6] means every day triggers selection."""
        result = group_album_service.select_daily_albums(sample_group.id, n=1)
        assert len(result) == 1


class TestPrioritySelection:
    """Draw integration for the priority-pick feature."""

    def _enable_and_queue(self, db_session, group, user, threshold, queued_ga):
        from app.models import GroupParticipation, GroupSettings

        settings = db_session.query(GroupSettings).filter(GroupSettings.group_id == group.id).first()
        settings.priority_pick_threshold = threshold
        db_session.add(GroupParticipation(
            group_id=group.id, user_id=user.id, credits=threshold + 1,
            priority_group_album_id=queued_ga.id,
            priority_queued_at=datetime.now(tz=timezone.utc),
        ))
        db_session.commit()

    def _pending(self, db_session, group, user, spotify_id, title):
        album = _make_album(db_session, spotify_id, title)
        ga = GroupAlbum(group_id=group.id, album_id=album.id, added_by=user.id)
        db_session.add(ga)
        db_session.commit()
        db_session.refresh(ga)
        return ga

    def test_priority_pick_occupies_the_only_slot(
        self, group_album_service, sample_group, sample_user, db_session
    ):
        promoted = self._pending(db_session, sample_group, sample_user, "sp_p", "Promoted")
        other = self._pending(db_session, sample_group, sample_user, "sp_o", "Other")
        self._enable_and_queue(db_session, sample_group, sample_user, 2, promoted)

        results = group_album_service.select_daily_albums(sample_group.id, n=1)

        assert len(results) == 1
        assert results[0].album_id == promoted.album_id
        assert results[0].is_priority_pick is True
        # The non-promoted album stays pending.
        db_session.refresh(other)
        assert other.selected_date is None
        # Credit debited by the threshold (surplus retained: 3 - 2 = 1).
        from app.models import GroupParticipation

        row = db_session.query(GroupParticipation).filter(
            GroupParticipation.group_id == sample_group.id,
            GroupParticipation.user_id == sample_user.id,
        ).first()
        assert row.credits == 1
        assert row.priority_group_album_id is None

    def test_priority_fills_first_then_random_fills_remainder(
        self, group_album_service, sample_group, sample_user, db_session
    ):
        promoted = self._pending(db_session, sample_group, sample_user, "sp_p", "Promoted")
        self._pending(db_session, sample_group, sample_user, "sp_a", "A")
        self._pending(db_session, sample_group, sample_user, "sp_b", "B")
        self._enable_and_queue(db_session, sample_group, sample_user, 1, promoted)

        results = group_album_service.select_daily_albums(sample_group.id, n=2)

        album_ids = [ga.album_id for ga in results]
        assert len(results) == 2
        assert promoted.album_id in album_ids  # priority always drawn
        assert len(set(album_ids)) == 2  # promoted not double-selected
        # Only the promoted album is flagged; the random fill is not.
        assert {ga.album_id: ga.is_priority_pick for ga in results} == {
            album_id: album_id == promoted.album_id for album_id in album_ids
        }

    def test_priority_draw_retires_every_co_nomination(
        self, group_album_service, sample_group, sample_user, db_session, user_factory
    ):
        """A priority draw selects the album for everyone who nominated it."""
        other = user_factory(email="co@test.com", username="co_nominator")
        promoted = self._pending(db_session, sample_group, sample_user, "sp_p", "Promoted")
        co_nomination = GroupAlbum(
            group_id=sample_group.id, album_id=promoted.album_id, added_by=other.id
        )
        db_session.add(co_nomination)
        db_session.commit()
        self._enable_and_queue(db_session, sample_group, sample_user, 2, promoted)

        results = group_album_service.select_daily_albums(sample_group.id, n=1)

        assert len(results) == 1
        assert results[0].album_id == promoted.album_id
        # Both nominations are retired, so the album can't be drawn again later.
        db_session.refresh(co_nomination)
        db_session.refresh(promoted)
        assert co_nomination.selected_date is not None
        assert promoted.selected_date is not None
        # Flagged on every row, since responses report the earliest nomination.
        assert co_nomination.is_priority_pick is True
        assert promoted.is_priority_pick is True

    def test_two_members_promoting_one_album_fill_one_slot(
        self, group_album_service, sample_group, sample_user, db_session, user_factory
    ):
        """The second promoter is freed undebited rather than drawing a duplicate."""
        from app.models import GroupParticipation, GroupSettings

        other = user_factory(email="co@test.com", username="co_nominator")
        promoted = self._pending(db_session, sample_group, sample_user, "sp_p", "Promoted")
        co_nomination = GroupAlbum(
            group_id=sample_group.id, album_id=promoted.album_id, added_by=other.id
        )
        db_session.add(co_nomination)
        self._pending(db_session, sample_group, sample_user, "sp_a", "A")
        db_session.commit()

        self._enable_and_queue(db_session, sample_group, sample_user, 2, promoted)
        db_session.add(GroupParticipation(
            group_id=sample_group.id, user_id=other.id, credits=5,
            priority_group_album_id=co_nomination.id,
            priority_queued_at=datetime.now(tz=timezone.utc) + timedelta(minutes=1),
        ))
        db_session.commit()

        results = group_album_service.select_daily_albums(sample_group.id, n=2)

        assert len(results) == 2
        assert len({ga.album_id for ga in results}) == 2  # no duplicate album
        # The later promoter keeps every credit and is freed to pick again.
        row = db_session.query(GroupParticipation).filter(
            GroupParticipation.group_id == sample_group.id,
            GroupParticipation.user_id == other.id,
        ).first()
        assert row.credits == 5
        assert row.priority_group_album_id is None

    def test_no_priority_when_none_queued(
        self, group_album_service, sample_group, sample_group_album, db_session
    ):
        from app.models import GroupSettings

        settings = db_session.query(GroupSettings).filter(
            GroupSettings.group_id == sample_group.id
        ).first()
        settings.priority_pick_threshold = 2  # enabled, but nobody has queued a pick
        db_session.commit()

        results = group_album_service.select_daily_albums(sample_group.id, n=1)
        assert len(results) == 1
        assert results[0].id == sample_group_album.id
        assert results[0].is_priority_pick is False


# ==================== GROUP ACTIVITY (DASHBOARD BADGES) ====================


class TestGetGroupActivityForUser:
    def _review(self, db_session, user, album, *, is_draft=False, rating=8.0):
        from app.models import Review

        review = Review(user_id=user.id, album_id=album.id, rating=rating, is_draft=is_draft)
        db_session.add(review)
        db_session.commit()
        return review

    def _item(self, items, group_id):
        return next(i for i in items if i.group_id == group_id)

    def test_unreviewed_current_spin_counts(
        self, group_album_service, sample_group, sample_group_album, sample_user, db_session
    ):
        _mark_selected(db_session, sample_group_album)
        items = group_album_service.get_group_activity_for_user(sample_user)
        item = self._item(items, sample_group.id)
        assert item.unreviewed_today == 1
        assert item.rolls_remaining is None

    def test_reviewed_spin_not_counted(
        self, group_album_service, sample_group, sample_group_album, sample_album, sample_user, db_session
    ):
        _mark_selected(db_session, sample_group_album)
        self._review(db_session, sample_user, sample_album)
        items = group_album_service.get_group_activity_for_user(sample_user)
        assert self._item(items, sample_group.id).unreviewed_today == 0

    def test_draft_review_still_counts_as_unreviewed(
        self, group_album_service, sample_group, sample_group_album, sample_album, sample_user, db_session
    ):
        _mark_selected(db_session, sample_group_album)
        self._review(db_session, sample_user, sample_album, is_draft=True)
        items = group_album_service.get_group_activity_for_user(sample_user)
        assert self._item(items, sample_group.id).unreviewed_today == 1

    def test_counts_standing_spin_on_off_day(
        self, group_album_service, sample_group, sample_group_album, sample_user, db_session
    ):
        """A weekly group flags its standing (last-drawn) spin even on a non-draw day."""
        from datetime import date

        settings = db_session.query(GroupSettings).filter(
            GroupSettings.group_id == sample_group.id
        ).first()
        settings.selection_days = [2]  # Wednesday only
        db_session.commit()

        sample_group_album.selected_date = datetime(2026, 1, 7, 12, 0, 0, tzinfo=timezone.utc)
        db_session.commit()

        thursday = date(2026, 1, 8)
        with patch("app.services.group_album_service.group_today", return_value=thursday):
            items = group_album_service.get_group_activity_for_user(sample_user)
        assert self._item(items, sample_group.id).unreviewed_today == 1

    def test_dealer_group_reports_rolls_not_reviews(
        self, group_album_service, sample_group, sample_group_album, sample_user, db_session
    ):
        _mark_selected(db_session, sample_group_album)
        settings = db_session.query(GroupSettings).filter(
            GroupSettings.group_id == sample_group.id
        ).first()
        settings.dealer_mode = True
        settings.dealer_rolls_per_day = 3
        db_session.commit()

        items = group_album_service.get_group_activity_for_user(sample_user)
        item = self._item(items, sample_group.id)
        assert item.rolls_remaining == 3
        assert item.unreviewed_today == 0

    def test_global_group_gets_no_badge(
        self, group_album_service, global_group, sample_group_service, sample_album, sample_user, db_session
    ):
        sample_group_service.add_user(global_group.id, sample_user.id)
        ga = GroupAlbum(
            group_id=global_group.id,
            album_id=sample_album.id,
            added_by=sample_user.id,
            selected_date=datetime.now(tz=timezone.utc),
        )
        db_session.add(ga)
        db_session.commit()

        items = group_album_service.get_group_activity_for_user(sample_user)
        item = self._item(items, global_group.id)
        assert item.unreviewed_today == 0
        assert item.rolls_remaining is None


# ==================== GUESSING DISABLED ====================


def _disable_guessing(db_session, group_id: int) -> None:
    settings = (
        db_session.query(GroupSettings).filter(GroupSettings.group_id == group_id).first()
    )
    settings.allow_guessing = False
    db_session.commit()


class TestGuessingDisabled:
    """A group that turns guessing off must not be reachable through the API.

    The client hides the guess UI when allow_guessing is false, but check_guess
    returns the nominators outright — the whole point of the game — so the
    setting has to be enforced server-side too.
    """

    def test_check_guess_conflicts_when_disabled(
        self,
        group_album_service,
        sample_group,
        sample_group_album,
        sample_user,
        sample_group_service,
        user_factory,
        db_session,
    ):
        other = user_factory(email="other@test.com", username="other_user")
        sample_group_service.add_user(sample_group.id, other.id)
        _mark_selected(db_session, sample_group_album)
        _disable_guessing(db_session, sample_group.id)

        with pytest.raises(HTTPException) as exc_info:
            group_album_service.check_guess(
                sample_group.id,
                sample_group_album.id,
                other,
                NominationGuessCreate(guessed_user_id=sample_user.id),
            )

        assert exc_info.value.status_code == status.HTTP_409_CONFLICT
        assert exc_info.value.detail == "guessing_disabled"

    def test_get_guess_options_conflicts_when_disabled(
        self,
        group_album_service,
        sample_group,
        sample_group_album,
        sample_group_service,
        user_factory,
        db_session,
    ):
        other = user_factory(email="other@test.com", username="other_user")
        sample_group_service.add_user(sample_group.id, other.id)
        _disable_guessing(db_session, sample_group.id)

        with pytest.raises(HTTPException) as exc_info:
            group_album_service.get_guess_options(
                sample_group.id, sample_group_album.id, other
            )

        assert exc_info.value.status_code == status.HTTP_409_CONFLICT
        assert exc_info.value.detail == "guessing_disabled"

    def test_non_member_still_gets_403_not_409(
        self,
        group_album_service,
        sample_group,
        sample_group_album,
        sample_user,
        user_factory,
        db_session,
    ):
        """Membership is checked first, so a stranger cannot probe the setting."""
        outsider = user_factory(email="outsider@test.com", username="outsider_user")
        _mark_selected(db_session, sample_group_album)
        _disable_guessing(db_session, sample_group.id)

        with pytest.raises(HTTPException) as exc_info:
            group_album_service.check_guess(
                sample_group.id,
                sample_group_album.id,
                outsider,
                NominationGuessCreate(guessed_user_id=sample_user.id),
            )

        assert exc_info.value.status_code == status.HTTP_403_FORBIDDEN

    def test_guessing_allowed_when_the_group_has_no_settings_row(
        self,
        group_album_service,
        sample_group,
        sample_group_album,
        sample_user,
        sample_group_service,
        user_factory,
        db_session,
    ):
        """No settings row means the column default (enabled), matching the client."""
        other = user_factory(email="other@test.com", username="other_user")
        sample_group_service.add_user(sample_group.id, other.id)
        _mark_selected(db_session, sample_group_album)
        db_session.query(GroupSettings).filter(
            GroupSettings.group_id == sample_group.id
        ).delete()
        db_session.commit()

        result = group_album_service.check_guess(
            sample_group.id,
            sample_group_album.id,
            other,
            NominationGuessCreate(guessed_user_id=sample_user.id),
        )

        assert result.correct is True
