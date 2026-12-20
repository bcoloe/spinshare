"""Group schema definition for backend APIs."""

import re
from datetime import datetime
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import BaseModel, ConfigDict, Field, field_validator

MIN_GROUP_NAME = 3
MAX_GROUP_NAME = 50
MAX_DAILY_ALBUM_COUNT = 10
MIN_GUESS_USER_CAP = 3
MAX_GUESS_USER_CAP = 10
MAX_DAILY_NOMINATION_LIMIT = 50
MAX_DEALER_ROLLS_PER_DAY = 10
MAX_PRIORITY_PICK_THRESHOLD = 100
# Largest value an int4 primary key can hold.
MAX_PK = 2**31 - 1


class GroupBase(BaseModel):
    """Base group schema"""

    name: str = Field(..., min_length=MIN_GROUP_NAME, max_length=MAX_GROUP_NAME)

    @field_validator("name")
    @classmethod
    def validate_name(cls, v):
        pattern = re.compile(r"^[A-Za-z0-9_\- ]+$")
        if not bool(pattern.fullmatch(v)):
            raise ValueError("May only contain letters, numbers, spaces, hyphens, and underscores")
        return v


class GroupCreate(GroupBase):
    """Group creation schema"""

    is_public: bool = True


class GroupResponse(GroupBase):
    """Schema for group response"""

    id: int
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class GroupSettingsResponse(BaseModel):
    """Schema for group policy settings"""

    min_role_to_add_members: str
    min_role_to_nominate: str
    daily_album_count: int
    allow_guessing: bool
    guess_user_cap: int
    chaos_mode: bool
    daily_nomination_limit: int | None
    timezone: str
    selection_days: list[int]
    catch_up_enabled: bool
    dealer_mode: bool
    dealer_rolls_per_day: int
    priority_pick_threshold: int | None

    model_config = ConfigDict(from_attributes=True)


class GroupSettingsUpdate(BaseModel):
    """Schema for updating group policy settings"""

    min_role_to_add_members: str | None = None
    min_role_to_nominate: str | None = None
    daily_album_count: int | None = None
    allow_guessing: bool | None = None
    guess_user_cap: int | None = None
    chaos_mode: bool | None = None
    daily_nomination_limit: int | None = None
    timezone: str | None = None
    selection_days: list[int] | None = None
    catch_up_enabled: bool | None = None
    dealer_mode: bool | None = None
    dealer_rolls_per_day: int | None = None
    priority_pick_threshold: int | None = None

    @field_validator("min_role_to_add_members", "min_role_to_nominate")
    @classmethod
    def validate_role(cls, v):
        if v is None:
            return v
        valid = {"owner", "admin", "member"}
        if v.lower() not in valid:
            raise ValueError(f"Must be one of: {', '.join(sorted(valid))}")
        return v.lower()

    @field_validator("daily_album_count")
    @classmethod
    def validate_count(cls, v):
        if v is None:
            return v
        if v < 1 or v > MAX_DAILY_ALBUM_COUNT:
            raise ValueError(f"Must be between 1 and {MAX_DAILY_ALBUM_COUNT}")
        return v

    @field_validator("guess_user_cap")
    @classmethod
    def validate_guess_user_cap(cls, v):
        if v is None:
            return v
        if v < MIN_GUESS_USER_CAP or v > MAX_GUESS_USER_CAP:
            raise ValueError(f"Must be between {MIN_GUESS_USER_CAP} and {MAX_GUESS_USER_CAP}")
        return v

    @field_validator("daily_nomination_limit")
    @classmethod
    def validate_daily_nomination_limit(cls, v):
        if v is None:
            return v
        if v < 1 or v > MAX_DAILY_NOMINATION_LIMIT:
            raise ValueError(f"Must be between 1 and {MAX_DAILY_NOMINATION_LIMIT}")
        return v

    @field_validator("dealer_rolls_per_day")
    @classmethod
    def validate_dealer_rolls_per_day(cls, v):
        if v is None:
            return v
        if v < 1 or v > MAX_DEALER_ROLLS_PER_DAY:
            raise ValueError(f"Must be between 1 and {MAX_DEALER_ROLLS_PER_DAY}")
        return v

    @field_validator("priority_pick_threshold")
    @classmethod
    def validate_priority_pick_threshold(cls, v):
        # None disables the feature; any stored value is a credit *cost*, so it has
        # to be a positive number the ledger can actually debit. A negative value
        # would read as "enabled" while inverting every comparison that guards a
        # promotion, and an unbounded one overflows the int4 column on write.
        if v is None:
            return v
        if v < 1 or v > MAX_PRIORITY_PICK_THRESHOLD:
            raise ValueError(f"Must be between 1 and {MAX_PRIORITY_PICK_THRESHOLD}")
        return v

    @field_validator("timezone")
    @classmethod
    def validate_timezone(cls, v):
        if v is None:
            return v
        try:
            ZoneInfo(v)
        except (ZoneInfoNotFoundError, KeyError):
            raise ValueError(f"Unknown timezone: {v!r}")
        return v

    @field_validator("selection_days")
    @classmethod
    def validate_selection_days(cls, v):
        if v is None:
            return v
        if not v:
            raise ValueError("At least one selection day is required")
        if any(d < 0 or d > 6 for d in v):
            raise ValueError("Each day must be between 0 (Monday) and 6 (Sunday)")
        if len(set(v)) != len(v):
            raise ValueError("Selection days must not contain duplicates")
        return sorted(v)


class GroupModifyRequest(BaseModel):
    """Schema for modifying group metadata and policy settings"""

    name: str | None = None
    is_public: bool | None = None
    settings: GroupSettingsUpdate | None = None

    @field_validator("name")
    @classmethod
    def validate_name(cls, v):
        if v is None:
            return v
        if len(v) < MIN_GROUP_NAME or len(v) > MAX_GROUP_NAME:
            raise ValueError(f"Character limit violation [{MIN_GROUP_NAME}, {MAX_GROUP_NAME}]")
        pattern = re.compile(r"^[A-Za-z0-9_\- ]+$")
        if not bool(pattern.fullmatch(v)):
            raise ValueError("May only contain letters, numbers, spaces, hyphens, and underscores")
        return v


class GroupDetailResponse(GroupResponse):
    """Extended group response with visibility, member count, and policy settings"""

    is_public: bool
    is_global: bool
    is_bot_group: bool = False
    member_count: int
    current_user_role: str | None = None
    settings: GroupSettingsResponse | None = None


class GroupMemberResponse(BaseModel):
    """Schema for a single group member"""

    user_id: int
    username: str
    role: str
    joined_at: datetime
    first_name: str | None = None
    last_name: str | None = None
    name_is_public: bool = False

    model_config = ConfigDict(from_attributes=True)


class AlbumsPerMemberItem(BaseModel):
    """Album count for a single group member"""

    username: str
    count: int


class GroupDecadeBreakdownItem(BaseModel):
    """Album count for a single release decade"""

    decade: str
    count: int


class GuessHistogramBucket(BaseModel):
    """One bucket of the group-wide guess-accuracy histogram."""

    label: str  # e.g. "0–10%", "90–100%"
    count: int  # number of albums whose per-album correct% falls in this bucket


class MemberGuessAccuracyItem(BaseModel):
    """Per-member guess accuracy across all nominations they've guessed in a group."""

    username: str
    total_guesses: int
    correct_guesses: int
    accuracy: float  # 0.0–1.0


class GroupAlbumHighlight(BaseModel):
    """A surfaced album with its member rating aggregate, for the group highlight lists."""

    album_id: int
    title: str
    artist: str
    cover_url: str | None = None
    release_date: str | None = None
    avg_rating: float
    median_rating: float
    review_count: int
    rating_spread: float  # population standard deviation of member ratings
    min_rating: float
    max_rating: float
    nominators: list[str]
    # True while the viewer can still guess the nominator; nominators is then empty.
    nominators_hidden: bool = False


class GroupAlbumHighlightsResponse(BaseModel):
    """Group-wide favorite, least favorite, and most divisive albums."""

    favorites: list[GroupAlbumHighlight]
    least_favorites: list[GroupAlbumHighlight]
    controversial: list[GroupAlbumHighlight]


class GroupStatsResponse(BaseModel):
    """Aggregate statistics for a group"""

    member_count: int
    albums_added: int
    albums_reviewed: int
    formed_at: datetime
    albums_per_member: list[AlbumsPerMemberItem]
    selected_per_member: list[AlbumsPerMemberItem]
    decade_breakdown: list[GroupDecadeBreakdownItem]
    guess_histogram: list[GuessHistogramBucket]
    member_guess_accuracy: list[MemberGuessAccuracyItem]


class RoleUpdateRequest(BaseModel):
    """Schema for updating a member's role"""

    role: str

    @field_validator("role")
    @classmethod
    def validate_role(cls, v):
        valid = {"owner", "admin", "member"}
        if v.lower() not in valid:
            raise ValueError(f"Must be one of: {', '.join(sorted(valid))}")
        return v.lower()


class AddMemberRequest(BaseModel):
    """Schema for adding a user to a group by admin"""

    # Primary keys are positive int4; reject anything that could never name a row
    # rather than spending a query on it.
    user_id: int = Field(..., gt=0, le=MAX_PK)


class JoinGroupRequest(BaseModel):
    """Join group request schema"""

    id: int = Field(..., gt=0, le=MAX_PK)


class JoinGroupResponse(BaseModel):
    """Join group response"""

    joined_at: datetime

    model_config = ConfigDict(from_attributes=True)
