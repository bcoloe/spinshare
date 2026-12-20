export interface GroupResponse {
  id: number
  name: string
  created_at: string
}

export interface GroupSettings {
  min_role_to_add_members: 'owner' | 'admin' | 'member'
  min_role_to_nominate: 'owner' | 'admin' | 'member'
  daily_album_count: number
  allow_guessing: boolean
  guess_user_cap: number
  chaos_mode: boolean
  daily_nomination_limit: number | null
  timezone: string
  selection_days: number[]
  catch_up_enabled: boolean
  dealer_mode: boolean
  dealer_rolls_per_day: number
  priority_pick_threshold: number | null
}

export interface GroupDetailResponse extends GroupResponse {
  is_public: boolean
  is_global: boolean
  is_bot_group: boolean
  member_count: number
  current_user_role: 'owner' | 'admin' | 'member' | null
  settings: GroupSettings | null
}

export interface GroupActivityItem {
  group_id: number
  unreviewed_today: number
  rolls_remaining: number | null
}

export interface ParticipationResponse {
  threshold: number | null
  credits: number
  can_pick: boolean
  pending_pick: import('./album').GroupAlbumResponse | null
  // 1-based place in the group's shared priority queue (null when no pick is
  // standing); queue_size is the total number of picks currently queued.
  queue_position: number | null
  queue_size: number
}

export interface GroupMemberResponse {
  user_id: number
  username: string
  role: 'owner' | 'admin' | 'member'
  joined_at: string
  first_name: string | null
  last_name: string | null
  name_is_public: boolean
}

export interface AlbumsPerMemberItem {
  username: string
  count: number
}

export interface GroupDecadeBreakdownItem {
  decade: string
  count: number
}

export interface GuessHistogramBucket {
  label: string
  count: number
}

export interface MemberGuessAccuracyItem {
  username: string
  total_guesses: number
  correct_guesses: number
  accuracy: number
}

export interface GroupStatsResponse {
  member_count: number
  albums_added: number
  albums_reviewed: number
  formed_at: string
  albums_per_member: AlbumsPerMemberItem[]
  selected_per_member: AlbumsPerMemberItem[]
  decade_breakdown: GroupDecadeBreakdownItem[]
  guess_histogram: GuessHistogramBucket[]
  member_guess_accuracy: MemberGuessAccuracyItem[]
}

export interface GroupAlbumHighlight {
  album_id: number
  title: string
  artist: string
  cover_url: string | null
  release_date: string | null
  avg_rating: number
  median_rating: number
  review_count: number
  /** Population standard deviation of member ratings. */
  rating_spread: number
  min_rating: number
  max_rating: number
  nominators: string[]
  /** True while the viewer can still guess the nominator; `nominators` is then empty. */
  nominators_hidden: boolean
}

export interface GroupAlbumHighlightsResponse {
  favorites: GroupAlbumHighlight[]
  least_favorites: GroupAlbumHighlight[]
  controversial: GroupAlbumHighlight[]
}

export interface GroupCreate {
  name: string
  is_public: boolean
}

export interface GroupModify {
  name?: string
  is_public?: boolean
  settings?: {
    min_role_to_add_members?: string
    min_role_to_nominate?: string
    daily_album_count?: number
    allow_guessing?: boolean
    guess_user_cap?: number
    chaos_mode?: boolean
    daily_nomination_limit?: number | null
    timezone?: string
    selection_days?: number[]
    catch_up_enabled?: boolean
    dealer_mode?: boolean
    dealer_rolls_per_day?: number
    priority_pick_threshold?: number | null
  }
}

/** Invite payload — supply exactly one of `email` or `username`. */
export type InvitationCreate = { email: string; username?: never } | { username: string; email?: never }

export interface InvitationResponse {
  id: number
  group_id: number
  group_name: string
  invited_email: string
  invited_by: number
  inviter_username: string
  token: string
  created_at: string
  expires_at: string
  accepted_at: string | null
  status: 'pending' | 'accepted' | 'expired'
}

export interface InviteLinkResponse {
  id: number
  group_id: number
  group_name: string
  created_by: number
  creator_username: string
  token: string
  created_at: string
}
