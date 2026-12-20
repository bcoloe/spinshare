# backend/app/routers/groups.py

from app.dependencies import (
    get_current_user,
    get_current_user_optional,
    get_group_service,
    get_participation_service,
    require_group_role,
)
from app.models import User
from app.models.group import GroupRole
from app.schemas.group import (
    AddMemberRequest,
    GroupAlbumHighlightsResponse,
    GroupCreate,
    GroupDetailResponse,
    GroupMemberResponse,
    GroupModifyRequest,
    GroupResponse,
    GroupSettingsResponse,
    GroupStatsResponse,
    JoinGroupResponse,
    RoleUpdateRequest,
)
from app.schemas.participation import ParticipationResponse, PriorityPickRequest
from app.services.group_service import GroupService
from app.services.participation_service import ParticipationService
from fastapi import APIRouter, Depends, HTTPException, status

router = APIRouter(prefix="/groups", tags=["groups"])


# ==================== CRUD ====================


@router.post("/", response_model=GroupResponse, status_code=status.HTTP_201_CREATED)
def create_group(
    group_data: GroupCreate,
    current_user: User = Depends(get_current_user),
    group_service: GroupService = Depends(get_group_service),
):
    """Create a new group. The requesting user becomes the Owner."""
    return group_service.create_group(group_data, current_user)


@router.get("/search", response_model=list[GroupDetailResponse])
def search_groups(
    query: str | None = None,
    username: str | None = None,
    limit: int = 10,
    current_user: User = Depends(get_current_user),
    group_service: GroupService = Depends(get_group_service),
):
    """Search public groups by partial name and/or member username."""
    groups = group_service.search_groups(query=query, username=username, limit=limit)

    # Both of these used to be one query per result: a role lookup and a full
    # member-row load to take a length. Settings and bot sources are eager-loaded
    # by search_groups, so the whole response now costs a fixed number of reads
    # no matter how many groups match.
    group_ids = [g.id for g in groups]
    roles = group_service.get_user_roles(current_user.id, group_ids)
    member_counts = group_service.get_member_counts(group_ids)

    return [
        GroupDetailResponse(
            id=g.id,
            name=g.name,
            created_at=g.created_at,
            is_public=g.is_public,
            is_global=g.is_global,
            is_bot_group=bool(g.bot_sources),
            member_count=member_counts.get(g.id, 0),
            current_user_role=(role.value if (role := roles.get(g.id)) else None),
            settings=GroupSettingsResponse.model_validate(g.settings) if g.settings else None,
        )
        for g in groups
    ]


@router.get("/name/{group_name}", response_model=GroupDetailResponse)
def get_group_by_name(
    group_name: str,
    current_user: User | None = Depends(get_current_user_optional),
    group_service: GroupService = Depends(get_group_service),
):
    """Get group by name (case-insensitive).

    Private groups require membership (admins exempt). Anonymous visitors may
    read only the global group or bot groups.
    """
    group = group_service.get_group_by_name(group_name)
    if group is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Group not found")
    # The role is read first and handed to the gate: it already answers
    # "is this user a member?", so the gate need not read the same row again.
    current_role = group_service.get_user_role(current_user.id, group.id) if current_user else None
    group_service.require_public_or_member(
        group, current_user, is_member=current_role is not None
    )
    return GroupDetailResponse(
        id=group.id,
        name=group.name,
        created_at=group.created_at,
        is_public=group.is_public,
        is_global=group.is_global,
        is_bot_group=bool(group.bot_sources),
        member_count=len(group.members),
        current_user_role=current_role.value if current_role else None,
        settings=GroupSettingsResponse.model_validate(group.settings) if group.settings else None,
    )


@router.get("/{group_id}", response_model=GroupDetailResponse)
def get_group(
    group_id: int,
    current_user: User | None = Depends(get_current_user_optional),
    group_service: GroupService = Depends(get_group_service),
):
    """Get group by ID.

    Private groups require membership (admins exempt). Anonymous visitors may
    read only the global group or bot groups.
    """
    group = group_service.get_group_by_id(group_id)
    # The role is read first and handed to the gate: it already answers
    # "is this user a member?", so the gate need not read the same row again.
    current_role = group_service.get_user_role(current_user.id, group_id) if current_user else None
    group_service.require_public_or_member(
        group, current_user, is_member=current_role is not None
    )
    return GroupDetailResponse(
        id=group.id,
        name=group.name,
        created_at=group.created_at,
        is_public=group.is_public,
        is_global=group.is_global,
        is_bot_group=bool(group.bot_sources),
        member_count=len(group.members),
        current_user_role=current_role.value if current_role else None,
        settings=GroupSettingsResponse.model_validate(group.settings) if group.settings else None,
    )


@router.patch("/{group_id}", response_model=GroupDetailResponse)
def update_group(
    group_id: int,
    update_data: GroupModifyRequest,
    current_user: User = Depends(get_current_user),
    group_service: GroupService = Depends(get_group_service),
):
    """Update group settings. Requires Admin or Owner role."""
    group_service.update_group_settings(group_id, current_user.id, update_data)
    group = group_service.get_group_by_id(group_id)
    current_role = group_service.get_user_role(current_user.id, group_id)
    return GroupDetailResponse(
        id=group.id,
        name=group.name,
        created_at=group.created_at,
        is_public=group.is_public,
        is_global=group.is_global,
        is_bot_group=bool(group.bot_sources),
        member_count=len(group.members),
        current_user_role=current_role.value if current_role else None,
        settings=GroupSettingsResponse.model_validate(group.settings) if group.settings else None,
    )


@router.delete("/{group_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_group(
    group_id: int,
    current_user: User = Depends(get_current_user),
    group_service: GroupService = Depends(get_group_service),
):
    """Delete a group. Requires Owner role."""
    group_service.delete_group(group_id, current_user.id)


# ==================== STATS ====================


@router.get("/{group_id}/stats", response_model=GroupStatsResponse)
def get_group_stats(
    group_id: int,
    current_user: User | None = Depends(get_current_user_optional),
    group_service: GroupService = Depends(get_group_service),
):
    """Get aggregate statistics for a group.

    Requires membership (admins exempt). Anonymous visitors may read stats
    only for the global group or bot groups.
    """
    group = group_service.get_group_by_id(group_id)
    group_service.require_public_or_member(group, current_user)
    return group_service.get_group_stats(group_id)


@router.get("/{group_id}/stats/albums", response_model=GroupAlbumHighlightsResponse)
def get_group_album_highlights(
    group_id: int,
    current_user: User | None = Depends(get_current_user_optional),
    group_service: GroupService = Depends(get_group_service),
):
    """Get the group's favorite, least favorite, and most controversial albums.

    Same access rules as the group stats endpoint. Nominators are withheld on
    albums the caller can still guess.
    """
    group = group_service.get_group_by_id(group_id)
    group_service.require_public_or_member(group, current_user)
    viewer_id = current_user.id if current_user else None
    return group_service.get_album_highlights(group_id, viewer_id=viewer_id)


# ==================== MEMBERSHIP ====================


@router.post("/{group_id}/join", response_model=JoinGroupResponse)
def join_group(
    group_id: int,
    current_user: User = Depends(get_current_user),
    group_service: GroupService = Depends(get_group_service),
):
    """Join a public group."""
    group = group_service.get_group_by_id(group_id)
    if not group.is_public:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Cannot join a private group without an invitation",
        )
    group_service.add_user(group_id, current_user.id)
    joined_at = group_service.get_group_join_date(current_user.id, group_id)
    return JoinGroupResponse(joined_at=joined_at)


@router.post("/{group_id}/members", status_code=status.HTTP_201_CREATED)
def add_member(
    group_id: int,
    body: AddMemberRequest,
    current_user: User = Depends(get_current_user),
    group_service: GroupService = Depends(get_group_service),
):
    """Add a user to a group. Required role is configured per group (default: Admin or Owner)."""
    settings = group_service.get_group_settings(group_id)
    group_service.require_permission(
        current_user.id, group_id, GroupRole(settings.min_role_to_add_members)
    )
    group_service.add_user(group_id, body.user_id)


@router.delete("/{group_id}/members/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_member(
    group_id: int,
    user_id: int,
    current_user: User = Depends(get_current_user),
    group_service: GroupService = Depends(get_group_service),
):
    """Remove a user from a group. Admins/Owners can remove others; members can remove themselves."""
    group_service.remove_user(group_id, user_id, current_user.id)


@router.get("/{group_id}/members", response_model=list[GroupMemberResponse])
def list_members(
    group_id: int,
    current_user: User | None = Depends(get_current_user_optional),
    group_service: GroupService = Depends(get_group_service),
):
    """List all members of a group.

    Requires membership (admins exempt). Anonymous visitors may read the
    member list only for the global group or bot groups.
    """
    group = group_service.get_group_by_id(group_id)
    group_service.require_public_or_member(group, current_user)
    return group_service.get_group_members(group_id)


@router.get("/{group_id}/members/{user_id}", response_model=GroupMemberResponse)
def get_member(
    group_id: int,
    user_id: int,
    current_user: User | None = Depends(get_current_user_optional),
    group_service: GroupService = Depends(get_group_service),
):
    """Get a specific member's info (role, join date).

    Requires membership (admins exempt). Anonymous visitors may read this
    only for the global group or bot groups.
    """
    group = group_service.get_group_by_id(group_id)
    group_service.require_public_or_member(group, current_user)
    members = group_service.get_group_members(group_id)
    member = next((m for m in members if m["user_id"] == user_id), None)
    if member is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"User {user_id} is not a member of this group",
        )
    return member


# ==================== ROLES ====================


@router.put("/{group_id}/members/{user_id}/role", response_model=GroupMemberResponse)
def update_member_role(
    group_id: int,
    user_id: int,
    body: RoleUpdateRequest,
    current_user: User = Depends(get_current_user),
    group_service: GroupService = Depends(get_group_service),
):
    """Update a member's role. Setter must hold a role >= the target role."""
    group_service.set_user_role(user_id, current_user.id, group_id, GroupRole(body.role))
    members = group_service.get_group_members(group_id)
    return next(m for m in members if m["user_id"] == user_id)


# ==================== PRIORITY PICK ====================


@router.get(
    "/{group_id}/participation/me",
    response_model=ParticipationResponse,
    dependencies=[Depends(require_group_role())],
)
def get_my_participation(
    group_id: int,
    current_user: User = Depends(get_current_user),
    participation_service: ParticipationService = Depends(get_participation_service),
):
    """Return the caller's priority-pick standing (credits, threshold, pending pick).

    Requires membership, matching the priority-pick writes below.
    """
    return participation_service.get_progress(group_id, current_user.id)


@router.post("/{group_id}/participation/priority-pick", response_model=ParticipationResponse)
def set_priority_pick(
    group_id: int,
    body: PriorityPickRequest,
    current_user: User = Depends(get_current_user),
    participation_service: ParticipationService = Depends(get_participation_service),
):
    """Promote one of the caller's pending nominations to the front of the line.

    Also used to change a standing pick: re-posting with a different nomination
    repoints the promotion (no cost, since credits are debited only at draw time).
    """
    return participation_service.set_priority_pick(
        group_id, current_user.id, body.group_album_id
    )


@router.delete("/{group_id}/participation/priority-pick", response_model=ParticipationResponse)
def clear_priority_pick(
    group_id: int,
    current_user: User = Depends(get_current_user),
    participation_service: ParticipationService = Depends(get_participation_service),
):
    """Cancel the caller's queued priority pick, if any. Idempotent."""
    return participation_service.clear_priority_pick(group_id, current_user.id)
