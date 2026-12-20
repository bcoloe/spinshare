"""Group service."""

from collections import Counter, defaultdict
from collections.abc import Sequence
from datetime import datetime
from statistics import median, pstdev

from app.models import (
    Album,
    AlbumDeal,
    Group,
    GroupAlbum,
    GroupSettings,
    Message,
    NominationGuess,
    Review,
    User,
    group_members,
)
from app.models.group import GroupRole
from app.schemas.group import (
    GroupCreate,
    GroupModifyRequest,
    GuessHistogramBucket,
    MemberGuessAccuracyItem,
)
from app.schemas.notification import NotificationType
from app.services import user_service
from app.services.notification_service import NotificationService
from fastapi import HTTPException, status
from sqlalchemy import exists, func, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload


class GroupService:
    """Service layer for Group operations"""

    def __init__(self, db: Session):
        self.db = db

    # ==================== CREATE ====================

    def create_group(self, group_data: GroupCreate, user: User) -> Group:
        """Create a new group, its creator's owner membership, and its settings.

        Everything a usable group needs is written in ONE transaction and committed
        once. It used to take four commits, which was not survivable: ``app.database``
        uses a NullPool, so each commit returns the connection to the pool — which
        closes it — and every later statement dials the database again. A cold start
        or a blip between those commits raised ``OperationalError`` (503 via the
        global handler) *after* the group row was already durable, stranding either

        * a group with no member and no owner — ``delete_group`` requires Owner, so
          it 403s for everyone forever, and the name is taken so retrying 409s; or
        * a group with no ``GroupSettings`` — every daily selection and dealer roll
          then 404s with "Group settings not found".

        Raises:
            HTTPException 409 if group name already exists
        """
        existing_group = self.get_group_by_name(group_data.name)

        if existing_group:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT, detail="Group name already registered"
            )

        # Create group
        group = Group(name=group_data.name, created_by=user.id, is_public=group_data.is_public)

        try:
            self.db.add(group)
            # flush, not commit: assigns group.id while keeping the transaction open
            self.db.flush()

            self.add_user(group.id, user.id, commit=False)
            self.set_user_role(
                user.id, user.id, group.id, GroupRole.Owner, force=True, commit=False
            )
            self.db.add(GroupSettings(group_id=group.id))

            self.db.commit()
        except IntegrityError:
            self.db.rollback()
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Group creation failed due to constraint violation",
            ) from None
        except Exception:
            # Anything else (OperationalError above all) must take the half-built
            # group down with it rather than leaving it stranded and unrecoverable.
            self.db.rollback()
            raise

        self.db.refresh(group)
        return group

    # ==================== ADD ====================

    def _start_chat_read_marker(self, group_id: int, user_id: int, *, commit: bool = True) -> None:
        """Start a new member's chat read position at the group's newest message.

        Joining a conversation means starting from now. Without this the member
        would arrive to a badge counting every message the group has ever sent,
        and would have to open the chat purely to dismiss a backlog that was
        never theirs to read.

        Anchored to a message id rather than to ``joined_at`` so the whole
        feature reasons about one monotonic ordering. Timestamps would put a
        second, fuzzier rule next to it — and ``now()`` is the transaction
        start in Postgres, so a join and a message written close together are
        not reliably ordered by it.

        ``commit=False`` leaves the update in the caller's open transaction.
        """
        newest = self.db.execute(
            select(func.max(Message.id)).where(Message.group_id == group_id)
        ).scalar()
        if newest is None:
            return  # No messages yet; null already reads as "nothing unread".

        self.db.execute(
            update(group_members)
            .where(
                group_members.c.group_id == group_id,
                group_members.c.user_id == user_id,
            )
            .values(last_read_message_id=newest)
        )
        if commit:
            self.db.commit()

    def add_user(self, group_id: int, user_id: int, *, commit: bool = True):
        """Add a user to the group.

        ``commit=False`` keeps the membership row inside the caller's transaction
        instead of ending it — used by :meth:`create_group`, which has to land the
        group, its owner and its settings atomically. Every external caller keeps
        the committing default, so the public contract is unchanged.
        """
        if self.is_user_in_group(user_id, group_id):
            return None
        group = self.get_group_by_id(group_id)
        user = user_service.UserService(self.db).get_user_by_id(user_id)

        # Only the ids are used (to address notifications), so read only the ids
        # rather than joining users for every member's full public profile.
        existing_member_ids = (
            list(
                self.db.execute(
                    select(group_members.c.user_id).where(
                        group_members.c.group_id == group_id
                    )
                ).scalars()
            )
            if not group.is_global
            else []
        )

        group.members.append(user)
        try:
            self.db.add(group)
            if commit:
                self.db.commit()
                self.db.refresh(group)
            else:
                self.db.flush()
        except IntegrityError:
            self.db.rollback()
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Add user failed due to constraint violation",
            ) from None

        self._start_chat_read_marker(group_id, user_id, commit=commit)

        # Notification fan-out commits per recipient, so it would break a caller's
        # open transaction — but ``existing_member_ids`` is snapshotted before the
        # append and is necessarily empty on the commit=False path (a group being
        # created has no prior members), so nothing fires there.
        #
        # Every recipient gets a byte-identical notification, so they go out as
        # one insert + one commit. ``create`` commits and refreshes per call,
        # which made the fan-out cost roughly three round trips per member.
        if existing_member_ids:
            NotificationService(self.db).create_many(
                user_ids=existing_member_ids,
                type=NotificationType.new_member_joined,
                message=f"{user.username} joined {group.name}",
                group_id=group_id,
            )

    # ==================== DELETE ====================

    def delete_group(self, group_id: int, deleted_by_user_id: int) -> Group:
        """Delete an existing group.

        TODO: add notification hooks for all group members impacted to send email

        Raises:
            HTTPException 403: If group is the global group or user lacks permission.
        """
        group = self.get_group_by_id(group_id)
        if group.is_global:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="The global group cannot be deleted",
            )

        self.require_permission(deleted_by_user_id, group_id, GroupRole.Owner)

        try:
            self.db.delete(group)
            self.db.commit()
        except IntegrityError:
            self.db.rollback()
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Cannot delete group due to existing dependencies",
            ) from None

    def remove_user(self, group_id: int, user_id: int, removed_by_user_id: int):
        """Remove a user from a group. If the removed user is the last member, the group is deleted.

        Raises:
            HTTPException 403 if user is not authorized to remove (i.e., >=admin or owner themselves)
            HTTPException 403 if removing the sole owner while other members remain
        """
        group = self.get_group_by_id(group_id)
        if not self.is_user_in_group(user_id, group_id):
            # Member isn't in the group
            return None

        user = user_service.UserService(self.db).get_user_by_id(user_id)
        user_role = self.get_user_role(user_id, group_id)

        # Only allow removal by group admin/owner or the member themselves
        if removed_by_user_id != user_id:
            self.require_permission(removed_by_user_id, group_id, min(GroupRole.Admin, user_role))

        # Block removal of the sole owner while other members would be left without one.
        # Exception: if the owner is the last member, allow the departure (group will be deleted).
        if (
            user_role == GroupRole.Owner
            and len(self.get_users_with_role(group_id, GroupRole.Owner)) == 1
            and len(group.members) > 1
        ):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Cannot remove the only group owner -- nominate a replacement first",
            )

        # Remove the departing member's unselected nominations. Only their own rows are
        # deleted — co-nominations of the same album by other members remain intact.
        # Nominations for albums already dealt to someone (dealer mode) are anonymized
        # instead, preserving other members' pools, histories, and guess reveals.
        dealt_album_ids = (
            select(AlbumDeal.album_id).where(AlbumDeal.group_id == group_id).scalar_subquery()
        )
        self.db.query(GroupAlbum).filter(
            GroupAlbum.group_id == group_id,
            GroupAlbum.added_by == user_id,
            GroupAlbum.selected_date.is_(None),
            GroupAlbum.album_id.in_(dealt_album_ids),
        ).update({"added_by": None}, synchronize_session="fetch")
        self.db.query(GroupAlbum).filter(
            GroupAlbum.group_id == group_id,
            GroupAlbum.added_by == user_id,
            GroupAlbum.selected_date.is_(None),
            GroupAlbum.album_id.notin_(dealt_album_ids),
        ).delete(synchronize_session="fetch")

        try:
            group.members.remove(user)
            self.db.commit()
        except IntegrityError:
            self.db.rollback()
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Cannot remove user due to existing dependencies",
            ) from None

        if not group.members and not group.is_global:
            try:
                self.db.delete(group)
                self.db.commit()
            except IntegrityError:
                self.db.rollback()
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Cannot delete group due to existing dependencies",
                ) from None

    # ==================== GET ====================
    def get_group_by_id(self, group_id: int) -> Group:
        """Get group by ID.

        Raises:
            HTTPException 404: If group not found.
        """
        group = self.db.query(Group).filter(Group.id == group_id).first()
        if not group:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Unable to find group with id {group_id}",
            )
        return group

    def get_group_by_name(self, group_name: str) -> Group | None:
        """Get group by name."""
        return self.db.query(Group).filter(Group.name_uniform == group_name.lower()).first()

    def get_global_group(self) -> Group | None:
        """Return the platform-wide global group, or None if it hasn't been seeded yet."""
        return self.db.query(Group).filter(Group.is_global == True).first()  # noqa: E712

    def get_group_join_date(self, user_id: int, group_id: int) -> datetime | None:
        """Get user join date."""
        stmt = select(group_members.c.joined_at).where(
            group_members.c.group_id == group_id, group_members.c.user_id == user_id
        )
        return self.db.execute(stmt).scalar()

    def get_user_role(self, user_id: int, group_id: int) -> GroupRole | None:
        stmt = select(group_members.c.role).where(
            group_members.c.user_id == user_id, group_members.c.group_id == group_id
        )
        role = self.db.execute(stmt).scalar()
        if role is not None:
            return GroupRole(role)
        return None

    def get_users_with_role(self, group_id: int, role: GroupRole) -> list[int]:
        stmt = select(group_members.c.user_id).where(
            group_members.c.group_id == group_id,
            group_members.c.role == role.value,
        )
        return list(self.db.execute(stmt).scalars().all())

    # ==================== ROLE MGMT ====================

    def is_admin(self, user_id: int, group_id: int) -> bool:
        """Is the user a group admin."""
        return self.get_user_role(user_id, group_id) == GroupRole.Admin

    def is_owner(self, user_id: int, group_id: int) -> bool:
        """Is the user the group owner."""
        return self.get_user_role(user_id, group_id) == GroupRole.Owner

    def is_admin_or_owner(self, user_id: int, group_id: int) -> bool:
        """Is the user a group admin or owner."""
        # One read of the membership row. Delegating to is_owner then is_admin
        # asked the database the same question twice.
        return self.get_user_role(user_id, group_id) in (GroupRole.Owner, GroupRole.Admin)

    def _roles_in_group(self, group_id: int, user_ids: set[int]) -> dict[int, GroupRole | None]:
        """Roles for several members of one group, in a single read.

        A user id missing from the result is not a member of the group, which is
        what ``is_user_in_group`` would have reported. Asking per user meant
        ``set_user_role`` read ``group_members`` four times — twice for each of
        two rows — before it could write anything.
        """
        rows = self.db.execute(
            select(group_members.c.user_id, group_members.c.role).where(
                group_members.c.group_id == group_id,
                group_members.c.user_id.in_(user_ids),
            )
        ).all()
        return {uid: GroupRole(role) if role is not None else None for uid, role in rows}

    def set_user_role(
        self,
        user_id: int,
        set_by_user_id: int,
        group_id: int,
        role: GroupRole,
        *,
        force: bool = False,
        commit: bool = True,
    ):
        """Set the user role within a group

        Args:
            user_id (int): User ID whose role is to be changed.
            set_by_user_id (int): User ID who initiated the change of role.
            group_id (int): Group ID for which to reflect the change.
            role (GroupRole): Desired role for user_id.
            force (optional, bool): Whether to bypass the role req. check on set_by_user_id and force the change.
                Defaults to False.
            commit (optional, bool): Whether to commit. False leaves the update in the
                caller's open transaction — used by :meth:`create_group`. External
                callers keep the committing default.

        Raises:
            HTTPException 403: If force=False and set_by_user_id is not an admin or owner.
            HTTPException 404: If the user_id is not in the group.
        """
        # Both memberships and both roles come from one read of group_members;
        # the checks below are the same ones require_membership / require_permission
        # make, raised in the same order with the same details.
        roles = self._roles_in_group(group_id, {user_id, set_by_user_id})

        if not force and set_by_user_id not in roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You must be a member of this group",
            )
        if user_id not in roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You must be a member of this group",
            )

        if not force:
            setter_role = roles[set_by_user_id]
            if setter_role is None or setter_role > role:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail=f"Requires at least {role.value} role",
                )

        current_role = roles[user_id]
        if (
            current_role == GroupRole.Owner
            and role != GroupRole.Owner
            and len(self.get_users_with_role(group_id, GroupRole.Owner)) == 1
        ):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Cannot demote the only group owner -- promote another member first",
            )

        try:
            stmt = (
                update(group_members)
                .where(group_members.c.user_id == user_id, group_members.c.group_id == group_id)
                .values(role=role.value)
            )
            self.db.execute(stmt)
            if commit:
                self.db.commit()
            else:
                self.db.flush()
        except IntegrityError:
            self.db.rollback()
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Cannot update user role due to existing dependencies",
            ) from None


    # ==================== HELPERS ====================
    def require_permission(self, user_id: int, group_id: int, min_role: GroupRole):
        """
        Require user to have at least the specified role.
        
        Raises:
            HTTPException 403: If user doesn't have sufficient permissions
        """
        user_role = self.get_user_role(user_id, group_id)
        if user_role is None or user_role > min_role:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Requires at least {min_role.value} role"
            )
    
    def require_membership(self, user_id: int, group_id: int) -> None:
        """
        Require user to be a member of the group.

        Raises:
            HTTPException 403: If user is not a member
        """
        if not self.is_user_in_group(user_id, group_id):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You must be a member of this group"
            )

    def require_public_or_member(
        self, group: Group, current_user: User | None, *, is_member: bool | None = None
    ) -> None:
        """Gate read access to a group for the landing-page/anonymous-browsing flows.

        Anonymous visitors may read only the global group or bot groups (the only
        groups meant to be public-facing); everyone else falls back to the existing
        is_public/admin/membership rule.

        Args:
            is_member: membership the caller has already established. Callers that
                read the caller's role anyway (the group-detail endpoints) pass it
                so the same ``group_members`` row is not fetched twice. Omitting
                it keeps the original behaviour of looking membership up here.

        Raises:
            HTTPException 401: Anonymous visitor, group is not global/bot.
            HTTPException 403: Authenticated non-member of a private, non-public group.
        """
        if current_user is None:
            if not (group.is_global or bool(group.bot_sources)):
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Authentication required",
                )
            return
        if (
            not group.is_public
            and not current_user.is_admin
            and not (
                self.is_user_in_group(current_user.id, group.id)
                if is_member is None
                else is_member
            )
        ):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Access denied",
            )

    # ==================== MUTATION ====================
    def update_group_settings(
        self, group_id: int, modified_by_user_id: int, update_data: GroupModifyRequest
    ):
        group = self.get_group_by_id(group_id)
        if group.is_global:
            self._authorize_global_settings_update(modified_by_user_id, update_data)
        else:
            self.require_permission(modified_by_user_id, group_id, GroupRole.Admin)

        # Change name
        if update_data.name is not None:
            self._update_group_name(group, update_data.name)

        # Change visibility
        if update_data.is_public is not None:
            group.is_public = update_data.is_public

        # Change policy settings
        if update_data.settings is not None:
            gs = self.get_group_settings(group_id)
            if update_data.settings.min_role_to_add_members is not None:
                gs.min_role_to_add_members = update_data.settings.min_role_to_add_members
            if update_data.settings.min_role_to_nominate is not None:
                gs.min_role_to_nominate = update_data.settings.min_role_to_nominate
            if update_data.settings.daily_album_count is not None:
                gs.daily_album_count = update_data.settings.daily_album_count
            if update_data.settings.allow_guessing is not None:
                gs.allow_guessing = update_data.settings.allow_guessing
            if update_data.settings.guess_user_cap is not None:
                gs.guess_user_cap = update_data.settings.guess_user_cap
            if update_data.settings.chaos_mode is not None:
                gs.chaos_mode = update_data.settings.chaos_mode
            if "daily_nomination_limit" in update_data.settings.model_fields_set:
                gs.daily_nomination_limit = update_data.settings.daily_nomination_limit
            if update_data.settings.timezone is not None:
                gs.timezone = update_data.settings.timezone
            if update_data.settings.selection_days is not None:
                gs.selection_days = update_data.settings.selection_days
            if update_data.settings.catch_up_enabled is not None:
                gs.catch_up_enabled = update_data.settings.catch_up_enabled
            if update_data.settings.dealer_mode is not None:
                gs.dealer_mode = update_data.settings.dealer_mode
            if update_data.settings.dealer_rolls_per_day is not None:
                gs.dealer_rolls_per_day = update_data.settings.dealer_rolls_per_day
            if "priority_pick_threshold" in update_data.settings.model_fields_set:
                gs.priority_pick_threshold = update_data.settings.priority_pick_threshold

        try:
            self.db.commit()
        except IntegrityError:
            self.db.rollback()
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Cannot update group settings due to existing dependencies.",
            ) from None

    def _authorize_global_settings_update(
        self, modified_by_user_id: int, update_data: GroupModifyRequest
    ) -> None:
        """Site admins may toggle dealer mode on the global group; every other field
        (name, visibility, other settings) stays locked for everyone, consistent with
        how the global group is seeded.

        Raises:
            HTTPException 403: If the actor isn't a site admin, or the payload touches
                anything besides dealer_mode / dealer_rolls_per_day.
        """
        actor = self.db.get(User, modified_by_user_id)
        if actor is None or not actor.is_admin:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="The global group settings cannot be modified",
            )
        out_of_scope = update_data.name is not None or update_data.is_public is not None
        if update_data.settings is not None:
            allowed_fields = {"dealer_mode", "dealer_rolls_per_day"}
            out_of_scope = out_of_scope or bool(
                update_data.settings.model_fields_set - allowed_fields
            )
        if out_of_scope:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only dealer mode can be changed on the global group",
            )

    def get_group_settings(self, group_id: int) -> GroupSettings:
        """Get settings for a group, creating defaults if missing.

        Raises:
            HTTPException 404: If group not found.
        """
        group = self.get_group_by_id(group_id)
        if group.settings is None:
            settings = GroupSettings(group_id=group_id)
            self.db.add(settings)
            self.db.commit()
            self.db.refresh(group)
        return group.settings

    def _update_group_name(self, group: Group, name: str):
        """Update the group name."""
        existing_group = self.get_group_by_name(name)
        if existing_group and existing_group.id != group.id:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT, detail="Group name already registered"
            )

        group.name = name

    # ==================== SEARCH ====================

    def search_groups(
        self, query: str | None = None, username: str | None = None, limit: int = 10
    ) -> list[Group]:
        """Search groups by partial name and/or member username, newest first.

        Public groups are always searchable. When filtering by username, private
        groups belonging to that user are also included. Results are ordered by
        creation date (newest first) so truncation by ``limit`` is deterministic.

        Settings and bot sources are eager-loaded: every caller renders them per
        result, and no model declares ``lazy=``, so without this each result row
        cost two further round trips.
        """
        q = self.db.query(Group).options(
            selectinload(Group.settings), selectinload(Group.bot_sources)
        )
        if not username:
            q = q.filter(Group.is_public == True)  # noqa: E712
        if query:
            q = q.filter(Group.name_uniform.contains(query.lower()))
        if username:
            q = q.join(Group.members).filter(func.lower(User.username) == username.lower())
        return q.order_by(Group.created_at.desc(), Group.id.desc()).limit(limit).all()

    # ==================== STATS ====================

    def get_group_stats(self, group_id: int) -> dict:
        """Return aggregate statistics for a group.

        Raises:
            HTTPException 404: If group not found.
        """
        # Eager-load albums (with their Album details) and members to avoid N+1
        # queries when iterating over group.albums and accessing ga.albums.release_date.
        group = (
            self.db.query(Group)
            .options(
                selectinload(Group.albums).joinedload(GroupAlbum.albums),
                selectinload(Group.members),
            )
            .filter(Group.id == group_id)
            .first()
        )
        if not group:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Unable to find group with id {group_id}",
            )

        # ``GroupAlbum.status`` is a hybrid, and its Python branch reads
        # ``self.albums.reviews`` — a relationship the eager load above does NOT
        # cover — so counting reviewed albums in Python was one query per album.
        # The hybrid's own SQL expression counts them all in a single statement.
        albums_reviewed = self.db.execute(
            select(func.count())
            .select_from(GroupAlbum)
            .where(GroupAlbum.group_id == group_id, GroupAlbum.status == "reviewed")
        ).scalar_one()
        member_ids = {m.id for m in group.members}

        # Collect nominator ID counts from eagerly-loaded albums (no extra query).
        all_nominator_ids = {ga.added_by for ga in group.albums if ga.added_by}
        user_id_counts = Counter(ga.added_by for ga in group.albums if ga.added_by)
        selected_id_counts = Counter(
            ga.added_by for ga in group.albums if ga.added_by and ga.selected_date is not None
        )

        # Decade breakdown — uses ga.albums (already eager-loaded, no N+1).
        decade_counts: dict[str, int] = {}
        for ga in group.albums:
            release_date = ga.albums.release_date if ga.albums else None
            try:
                year = int(str(release_date)[:4])
                decade = f"{(year // 10) * 10}s"
            except (TypeError, ValueError):
                decade = "Unknown"
            decade_counts[decade] = decade_counts.get(decade, 0) + 1
        decade_breakdown = sorted(
            [{"decade": d, "count": c} for d, c in decade_counts.items()],
            key=lambda x: x["decade"],
        )

        # ── Guess stats ──────────────────────────────────────────────────────
        # Fetch all guesses for surfaced albums in this group in one query.
        # An album is surfaced once selected (shared spins) or dealt to a member
        # (dealer mode) — guesses can only exist for surfaced albums.
        dealt_in_group = exists().where(
            AlbumDeal.group_id == GroupAlbum.group_id,
            AlbumDeal.album_id == GroupAlbum.album_id,
        )
        guess_rows = (
            self.db.query(NominationGuess)
            .join(GroupAlbum, NominationGuess.group_album_id == GroupAlbum.id)
            .filter(
                GroupAlbum.group_id == group_id,
                or_(GroupAlbum.selected_date.isnot(None), dealt_in_group),
            )
            .all()
        )

        # Per group-album: accumulate total/correct counts (for histogram).
        album_totals: dict[int, list[int]] = defaultdict(lambda: [0, 0])  # ga_id → [total, correct]
        # Per guesser: accumulate total/correct counts (for member leaderboard).
        guesser_totals: dict[int, list[int]] = defaultdict(lambda: [0, 0])  # user_id → [total, correct]

        for guess in guess_rows:
            album_totals[guess.group_album_id][0] += 1
            guesser_totals[guess.guessing_user_id][0] += 1
            if guess.correct:
                album_totals[guess.group_album_id][1] += 1
                guesser_totals[guess.guessing_user_id][1] += 1

        # Single user lookup for all nominators + guessers combined.
        all_user_ids = all_nominator_ids | set(guesser_totals.keys())
        if all_user_ids:
            users = self.db.query(User).filter(User.id.in_(all_user_ids)).all()
            username_map = {u.id: u.username for u in users}
        else:
            username_map = {}

        # Build nomination / selection counts per member now that username_map is ready.
        member_counts: dict[str, int] = {}
        outside_count = 0
        for uid, cnt in user_id_counts.items():
            if uid in member_ids:
                member_counts[username_map.get(uid, "Unknown")] = (
                    member_counts.get(username_map.get(uid, "Unknown"), 0) + cnt
                )
            else:
                outside_count += cnt
        albums_per_member = sorted(
            [{"username": u, "count": c} for u, c in member_counts.items()],
            key=lambda x: -x["count"],
        )
        if outside_count > 0:
            albums_per_member.append({"username": "Outside Group", "count": outside_count})

        selected_member_counts: dict[str, int] = {}
        selected_outside_count = 0
        for uid, cnt in selected_id_counts.items():
            if uid in member_ids:
                selected_member_counts[username_map.get(uid, "Unknown")] = (
                    selected_member_counts.get(username_map.get(uid, "Unknown"), 0) + cnt
                )
            else:
                selected_outside_count += cnt
        selected_per_member = sorted(
            [{"username": u, "count": c} for u, c in selected_member_counts.items()],
            key=lambda x: -x["count"],
        )
        if selected_outside_count > 0:
            selected_per_member.append({"username": "Outside Group", "count": selected_outside_count})

        # Build histogram (10 buckets: 0–10%, …, 90–100%) over per-album accuracy.
        BUCKET_LABELS = [
            "0–10%", "10–20%", "20–30%", "30–40%", "40–50%",
            "50–60%", "60–70%", "70–80%", "80–90%", "90–100%",
        ]
        bucket_counts = [0] * 10
        for total, correct in album_totals.values():
            rate = correct / total  # total > 0 guaranteed
            idx = min(int(rate * 10), 9)  # clamp 100% → bucket 9
            bucket_counts[idx] += 1
        guess_histogram = [
            GuessHistogramBucket(label=BUCKET_LABELS[i], count=bucket_counts[i])
            for i in range(10)
        ]

        member_guess_accuracy: list[MemberGuessAccuracyItem] = []
        for uid, (total, correct) in guesser_totals.items():
            member_guess_accuracy.append(
                MemberGuessAccuracyItem(
                    username=username_map.get(uid, "Unknown"),
                    total_guesses=total,
                    correct_guesses=correct,
                    accuracy=correct / total,
                )
            )
        member_guess_accuracy.sort(key=lambda x: -x.accuracy)

        return {
            "member_count": len(group.members),
            "albums_added": len(group.albums),
            "albums_reviewed": albums_reviewed,
            "formed_at": group.created_at,
            "albums_per_member": albums_per_member,
            "selected_per_member": selected_per_member,
            "decade_breakdown": decade_breakdown,
            "guess_histogram": guess_histogram,
            "member_guess_accuracy": member_guess_accuracy,
        }

    # ==================== ALBUM HIGHLIGHTS ====================

    FAVORITE_MIN_AVG = 8.0
    # Ratings an album needs before it can appear in any highlight list; capped
    # by member count so small groups still get lists.
    HIGHLIGHT_MIN_REVIEWS = 3
    SHIT_LIST_MAX_MEDIAN = 6.0
    # Population standard deviation, in rating points. 2.0 means ratings sit two
    # points from the group mean on average: 4/7/10 (2.45) qualifies, 6/8/10
    # (1.63) does not.
    CONTROVERSIAL_MIN_SPREAD = 2.0

    def get_album_highlights(self, group_id: int, viewer_id: int | None = None) -> dict:
        """Return the group's favorite, least favorite, and most controversial albums.

        Only surfaced albums (selected, or dealt to a member) are considered, so a
        pending nomination is never revealed. Ratings are published, rated reviews
        by current members — the same population as ``GroupAlbum.avg_rating`` —
        but are fetched individually because the spread needs every rating.

        Each list holds every qualifying album (uncapped):

        - favorites: average >= 8.0, highest first.
        - least_favorites: median <= 6.0, lowest median first. Median rather than
          mean so one generous outlier can't rescue a widely panned album.
        - controversial: population standard deviation of ratings >= 2.0,
          widest spread first.

        Nominators are withheld (``nominators_hidden``) on any album the viewer
        could still guess the nominator of, matching the review history. Anonymous
        viewers cannot guess, so they always see nominators.

        Raises:
            HTTPException 404: If group not found.
        """
        group = self.db.get(Group, group_id)
        if not group:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Unable to find group with id {group_id}",
            )

        # DISTINCT membership: duplicate group_members rows would otherwise
        # repeat a member's rating (see ReviewService._refresh_group_album_avgs).
        members = (
            select(group_members.c.user_id)
            .where(group_members.c.group_id == group_id)
            .distinct()
            .subquery()
        )
        dealt_in_group = exists().where(
            AlbumDeal.group_id == GroupAlbum.group_id,
            AlbumDeal.album_id == GroupAlbum.album_id,
        )
        surfaced_album_ids = (
            select(GroupAlbum.album_id)
            .where(
                GroupAlbum.group_id == group_id,
                or_(GroupAlbum.selected_date.isnot(None), dealt_in_group),
            )
            .distinct()
        )

        ratings: dict[int, list[float]] = defaultdict(list)
        for album_id, rating in self.db.execute(
            select(Review.album_id, Review.rating)
            .join(members, members.c.user_id == Review.user_id)
            .where(
                Review.album_id.in_(surfaced_album_ids),
                Review.is_draft == False,  # noqa: E712
                Review.rating.isnot(None),
            )
            # Deterministic accumulation order, matching the cached averages.
            .order_by(Review.album_id, Review.id)
        ).all():
            ratings[album_id].append(rating)

        member_count = self.db.scalar(select(func.count()).select_from(members)) or 0
        min_reviews = max(1, min(self.HIGHLIGHT_MIN_REVIEWS, member_count))
        eligible = {aid: rs for aid, rs in ratings.items() if len(rs) >= min_reviews}
        if not eligible:
            return {"favorites": [], "least_favorites": [], "controversial": []}

        stats = {
            aid: {
                "avg_rating": round(sum(rs) / len(rs), 2),
                "review_count": len(rs),
                "median_rating": round(median(rs), 2),
                "rating_spread": round(pstdev(rs), 2),
                "min_rating": min(rs),
                "max_rating": max(rs),
            }
            for aid, rs in eligible.items()
        }

        # Ties break on review count (more agreement is stronger signal), then id
        # so the lists are stable between requests.
        by_avg = sorted(stats, key=lambda a: (-stats[a]["avg_rating"], -stats[a]["review_count"], a))
        favorites = [a for a in by_avg if stats[a]["avg_rating"] >= self.FAVORITE_MIN_AVG]
        # A median at or under 6 cannot coexist with an 8+ average at 3+ ratings,
        # so the two lists never overlap.
        least = sorted(
            (a for a in stats if stats[a]["median_rating"] <= self.SHIT_LIST_MAX_MEDIAN),
            key=lambda a: (stats[a]["median_rating"], stats[a]["avg_rating"], a),
        )
        controversial = sorted(
            (a for a in stats if stats[a]["rating_spread"] >= self.CONTROVERSIAL_MIN_SPREAD),
            key=lambda a: (-stats[a]["rating_spread"], -stats[a]["review_count"], a),
        )

        shown = set(favorites) | set(least) | set(controversial)
        albums = {
            a.id: a for a in self.db.scalars(select(Album).where(Album.id.in_(shown))).all()
        }
        nominators: dict[int, set[str]] = defaultdict(set)
        nominator_ids: dict[int, set[int]] = defaultdict(set)
        for album_id, user_id, username in self.db.execute(
            select(GroupAlbum.album_id, User.id, User.username)
            .join(User, User.id == GroupAlbum.added_by)
            .where(GroupAlbum.group_id == group_id, GroupAlbum.album_id.in_(shown))
        ).all():
            nominators[album_id].add(username)
            nominator_ids[album_id].add(user_id)

        hidden = self._albums_with_open_guess(group, viewer_id, shown, nominator_ids)

        def build(album_id: int) -> dict:
            album = albums[album_id]
            is_hidden = album_id in hidden
            return {
                "album_id": album_id,
                "title": album.title,
                "artist": album.artist,
                "cover_url": album.cover_url,
                "release_date": album.release_date,
                **stats[album_id],
                "nominators": [] if is_hidden else sorted(nominators.get(album_id, ())),
                "nominators_hidden": is_hidden,
            }

        return {
            "favorites": [build(a) for a in favorites],
            "least_favorites": [build(a) for a in least],
            "controversial": [build(a) for a in controversial],
        }

    def _albums_with_open_guess(
        self,
        group: Group,
        viewer_id: int | None,
        album_ids: set[int],
        nominator_ids: dict[int, set[int]],
    ) -> set[int]:
        """Albums whose nominator the viewer may still guess, so must not be shown.

        Open when the group allows guessing, the album has a nominator, the viewer
        did not nominate it, and the viewer has no guess on any of the album's
        rows in this group (co-nominations share one guess).
        """
        if viewer_id is None or not album_ids:
            return set()
        if not (group.settings and group.settings.allow_guessing):
            return set()
        guessed = set(
            self.db.scalars(
                select(GroupAlbum.album_id)
                .join(NominationGuess, NominationGuess.group_album_id == GroupAlbum.id)
                .where(
                    GroupAlbum.group_id == group.id,
                    GroupAlbum.album_id.in_(album_ids),
                    NominationGuess.guessing_user_id == viewer_id,
                )
            ).all()
        )
        return {
            a
            for a in album_ids
            if nominator_ids.get(a) and viewer_id not in nominator_ids[a] and a not in guessed
        }

    # ==================== MEMBERS ====================

    def get_group_members(self, group_id: int) -> list[dict]:
        """Return members of a group with their role, join date, and public name info."""
        stmt = (
            select(
                group_members.c.user_id,
                User.username,
                User.first_name,
                User.last_name,
                User.name_is_public,
                group_members.c.role,
                group_members.c.joined_at,
            )
            .join(User, group_members.c.user_id == User.id)
            .where(group_members.c.group_id == group_id)
        )
        rows = self.db.execute(stmt).all()
        return [
            {
                "user_id": r.user_id,
                "username": r.username,
                "first_name": r.first_name,
                "last_name": r.last_name,
                "name_is_public": r.name_is_public,
                "role": r.role,
                "joined_at": r.joined_at,
            }
            for r in rows
        ]

    def get_member_counts(self, group_ids: Sequence[int]) -> dict[int, int]:
        """Member count per group id, in a single read.

        ``len(group.members)`` materialises every member's full User row just to
        take its length, which in a list endpoint is one such query per result.
        The join to ``users`` mirrors the relationship's own secondary join.
        """
        if not group_ids:
            return {}
        rows = self.db.execute(
            select(group_members.c.group_id, func.count())
            .select_from(group_members)
            .join(User, User.id == group_members.c.user_id)
            .where(group_members.c.group_id.in_(group_ids))
            .group_by(group_members.c.group_id)
        ).all()
        return {group_id: count for group_id, count in rows}

    def get_user_roles(self, user_id: int, group_ids: Sequence[int]) -> dict[int, GroupRole]:
        """One user's role in each of several groups, in a single read.

        Group ids the user is not a member of are simply absent, so callers read
        it with ``.get(group_id)`` exactly where they used to call
        :meth:`get_user_role` once per group.
        """
        if not group_ids:
            return {}
        rows = self.db.execute(
            select(group_members.c.group_id, group_members.c.role).where(
                group_members.c.user_id == user_id,
                group_members.c.group_id.in_(group_ids),
            )
        ).all()
        return {group_id: GroupRole(role) for group_id, role in rows if role is not None}

    # ==================== UTILS ====================
    def is_user_in_group(self, user_id: int, group_id: int) -> bool:
        """Determine whether a given user is in a group."""
        stmt = select(group_members).where(
            group_members.c.group_id == group_id, group_members.c.user_id == user_id
        )
        result = self.db.execute(stmt).first()
        return result is not None
