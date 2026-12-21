"""Album and review schema definitions for backend APIs."""

from datetime import datetime
from enum import StrEnum
from urllib.parse import urlparse

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.utils.url_parser import MusicService, coerce_album_identifier

# Domains currently whitelisted for artist_url.
_ALLOWED_ARTIST_URL_DOMAINS = {"bandcamp.com"}


def _coerce_or_none(service: MusicService, value: str | None) -> str | None:
    """Normalise a share URL or bare ID, passing None/"" through as None.

    Empty means "clear this link", which must survive untouched so the PATCH
    clear semantics in AlbumService.update_album_links still work.
    """
    if value is None or not value.strip():
        return None
    return coerce_album_identifier(service, value)


def validate_bandcamp_album_url(v: str | None) -> str | None:
    """Require a Bandcamp album URL from a whitelisted domain.

    Shared by AlbumCreate, AlbumLinksUpdate, and LinkReportService so the rule
    has exactly one definition.

    Raises:
        ValueError: If the URL is unparseable, off-domain, or not an album page.
    """
    if v is None:
        return v
    try:
        parsed = urlparse(v)
    except Exception:
        raise ValueError("artist_url must be a valid URL")
    netloc = parsed.netloc.lower()
    domain_ok = any(netloc.endswith("." + d) for d in _ALLOWED_ARTIST_URL_DOMAINS)
    if not domain_ok:
        allowed = ", ".join(sorted(_ALLOWED_ARTIST_URL_DOMAINS))
        raise ValueError(f"artist_url must be from a supported domain: {allowed}")
    if not parsed.path.lower().startswith("/album/"):
        raise ValueError("artist_url must point to an album page (path must start with /album/)")
    return v


def validate_wikipedia_album_url(v: str | None) -> str | None:
    """Require a wikipedia.org URL.

    Raises:
        ValueError: If the URL is unparseable or not on wikipedia.org.
    """
    if v is None:
        return v
    try:
        parsed = urlparse(v)
    except Exception:
        raise ValueError("wikipedia_url must be a valid URL")
    netloc = parsed.netloc.lower()
    if not (netloc == "wikipedia.org" or netloc.endswith(".wikipedia.org")):
        raise ValueError("wikipedia_url must be a wikipedia.org URL")
    return v


class AlbumSearchResult(BaseModel):
    album_id: int | None = None
    spotify_album_id: str | None = None
    apple_music_album_id: str | None = None
    youtube_music_id: str | None = None
    artist_url: str | None = None
    title: str
    artist: str
    release_date: str | None = None
    cover_url: str | None = None
    genres: list[str] = []


class AlbumSearchPage(BaseModel):
    items: list[AlbumSearchResult]
    next_offset: int | None = None


class GroupAlbumStatus(StrEnum):
    Pending = "pending"
    Selected = "selected"


# ==================== ALBUM ====================


class AlbumBase(BaseModel):
    spotify_album_id: str | None = None
    apple_music_album_id: str | None = None
    artist_url: str | None = None
    wikipedia_url: str | None = None
    title: str
    artist: str
    release_date: str | None = None
    cover_url: str | None = None


class AlbumCreate(AlbumBase):
    genres: list[str] = []
    youtube_music_id: str | None = None

    @field_validator("artist_url")
    @classmethod
    def validate_artist_url(cls, v: str | None) -> str | None:
        return validate_bandcamp_album_url(v)

    @model_validator(mode="after")
    def at_least_one_service_id(self) -> "AlbumCreate":
        if not any([
            self.spotify_album_id,
            self.apple_music_album_id,
            self.youtube_music_id,
            self.artist_url,
        ]):
            raise ValueError(
                "At least one of spotify_album_id, apple_music_album_id, "
                "youtube_music_id, or artist_url is required"
            )
        return self


class AlbumLinksUpdate(BaseModel):
    """Schema for admin-only album link corrections.

    The three ID-based fields accept either a bare service ID or a full share
    URL and normalise to the bare ID, since that is what people actually copy.
    An explicit ``null`` clears the link; an omitted field is left unchanged.
    """

    spotify_album_id: str | None = None
    apple_music_album_id: str | None = None
    youtube_music_id: str | None = None
    artist_url: str | None = None
    wikipedia_url: str | None = None

    @field_validator("spotify_album_id")
    @classmethod
    def coerce_spotify(cls, v: str | None) -> str | None:
        return _coerce_or_none(MusicService.Spotify, v)

    @field_validator("apple_music_album_id")
    @classmethod
    def coerce_apple_music(cls, v: str | None) -> str | None:
        return _coerce_or_none(MusicService.AppleMusic, v)

    @field_validator("youtube_music_id")
    @classmethod
    def coerce_youtube_music(cls, v: str | None) -> str | None:
        return _coerce_or_none(MusicService.YouTubeMusic, v)

    @field_validator("artist_url")
    @classmethod
    def validate_artist_url(cls, v: str | None) -> str | None:
        return validate_bandcamp_album_url(v)

    @field_validator("wikipedia_url")
    @classmethod
    def validate_wikipedia_url(cls, v: str | None) -> str | None:
        return validate_wikipedia_album_url(v)


class AlbumResponse(AlbumBase):
    id: int
    youtube_music_id: str | None = None
    added_at: datetime
    genres: list[str] = []

    model_config = ConfigDict(from_attributes=True)

    @classmethod
    def from_orm_with_genres(cls, album) -> "AlbumResponse":
        return cls(
            id=album.id,
            spotify_album_id=album.spotify_album_id,
            apple_music_album_id=album.apple_music_album_id,
            artist_url=album.artist_url,
            wikipedia_url=album.wikipedia_url,
            title=album.title,
            artist=album.artist,
            release_date=album.release_date,
            cover_url=album.cover_url,
            youtube_music_id=album.youtube_music_id,
            added_at=album.added_at,
            genres=[g.name for g in album.genres],
        )


# ==================== GROUP ALBUM ====================


class GroupAlbumCreate(BaseModel):
    album_id: int


class GroupAlbumStatusUpdate(BaseModel):
    status: GroupAlbumStatus


class GroupAlbumResponse(BaseModel):
    id: int
    group_id: int
    album_id: int
    added_by: int | None
    status: str
    added_at: datetime
    selected_date: datetime | None = None
    dealt_at: datetime | None = None  # when the album was dealt to the caller (dealer groups)
    album: AlbumResponse
    nomination_count: int = 1
    nominator_user_ids: list[int] = []
    avg_rating: float | None = None
    review_count: int = 0
    is_priority_pick: bool = False

    model_config = ConfigDict(from_attributes=True)

    @classmethod
    def from_orm(cls, ga) -> "GroupAlbumResponse":
        return cls(
            id=ga.id,
            group_id=ga.group_id,
            album_id=ga.album_id,
            added_by=ga.added_by,
            status=ga.status,
            added_at=ga.added_at,
            selected_date=ga.selected_date,
            album=AlbumResponse.from_orm_with_genres(ga.albums),
            nomination_count=getattr(ga, "nomination_count", 1),
            nominator_user_ids=getattr(ga, "nominator_user_ids", [ga.added_by] if ga.added_by is not None else []),
            avg_rating=getattr(ga, "avg_rating", None),
            review_count=getattr(ga, "review_count", 0),
            is_priority_pick=bool(ga.is_priority_pick),
        )


# ==================== URL RESOLVE ====================


class AlbumUrlResolveRequest(BaseModel):
    url: str
    artist: str | None = None
    album: str | None = None


# ==================== USER NOMINATION POOL ====================


class UserNominationResponse(BaseModel):
    album: AlbumResponse
    nominated_group_ids: list[int]


# ==================== REVIEW ====================


class ReviewCreate(BaseModel):
    rating: float | None = Field(None, ge=0, le=10)
    comment: str | None = Field(None, max_length=5000)
    is_draft: bool = False

    @model_validator(mode="after")
    def rating_required_when_published(self) -> "ReviewCreate":
        if not self.is_draft and self.rating is None:
            raise ValueError("rating is required when submitting a review")
        return self


class ReviewUpdate(BaseModel):
    rating: float | None = Field(None, ge=0, le=10)
    comment: str | None = Field(None, max_length=5000)
    is_draft: bool | None = None


class ReviewResponse(BaseModel):
    id: int
    album_id: int
    user_id: int
    rating: float | None
    comment: str | None = None
    is_draft: bool
    reviewed_at: datetime
    updated_at: datetime | None = None
    is_first_review: bool = False

    model_config = ConfigDict(from_attributes=True)


class AlbumReviewItem(BaseModel):
    """Review enriched with reviewer username, returned from the public album reviews endpoint."""

    id: int
    album_id: int
    user_id: int
    username: str
    first_name: str | None = None
    last_name: str | None = None
    rating: float | None
    comment: str | None = None
    is_draft: bool
    reviewed_at: datetime
    updated_at: datetime | None = None


class HistogramBucket(BaseModel):
    bucket_start: int
    bucket_end: int
    count: int


class AlbumStatsResponse(BaseModel):
    average_rating: float | None
    rating_stddev: float | None = None  # population std dev of ratings (spread / contentiousness)
    review_count: int
    nomination_count: int = 0  # distinct users who have nominated this album (any group)
    histogram: list[HistogramBucket]


class AlbumNominationCountsResponse(BaseModel):
    """Nomination counts for an album, optionally scoped to a group."""

    total_count: int  # distinct users who have nominated this album (any group)
    group_count: int | None = None  # distinct members nominating within the requested group;
    # None when no group is requested, the group is global/bot, or the caller is not a member
