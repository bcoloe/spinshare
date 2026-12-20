import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { groupService } from '../services/groupService'
import { invitationService } from '../services/invitationService'
import { inviteLinkService } from '../services/inviteLinkService'
import type { GroupCreate, GroupModify, InvitationCreate } from '../types/group'

export function useMyGroups(username: string) {
  return useQuery({
    queryKey: ['groups', 'mine', username],
    queryFn: () => groupService.searchByUsername(username),
    enabled: !!username,
  })
}

export function useGroupSearch(query: string) {
  return useQuery({
    queryKey: ['groups', 'search', query],
    queryFn: () => groupService.search(query),
    enabled: query.length >= 2,
  })
}

export function useGroup(groupId: number, enabled = true) {
  return useQuery({
    queryKey: ['groups', groupId],
    queryFn: () => groupService.getById(groupId),
    enabled: enabled && !!groupId,
  })
}

export function useGroupMembers(groupId: number, enabled = true) {
  return useQuery({
    queryKey: ['groups', groupId, 'members'],
    queryFn: () => groupService.getMembers(groupId),
    enabled: enabled && !!groupId,
    staleTime: 2 * 60 * 1000, // 2 minutes — membership changes infrequently
  })
}

export function useParticipation(groupId: number, enabled = true) {
  return useQuery({
    queryKey: ['groups', groupId, 'participation'],
    queryFn: () => groupService.getParticipation(groupId),
    enabled: enabled && !!groupId,
  })
}

export function useSetPriorityPick(groupId: number) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (groupAlbumId: number) => groupService.setPriorityPick(groupId, groupAlbumId),
    onSuccess: (progress) => {
      qc.setQueryData(['groups', groupId, 'participation'], progress)
      // A promoted nomination may be drawn on the next selection — keep album views fresh.
      qc.invalidateQueries({ queryKey: ['groups', groupId, 'albums'] })
    },
  })
}

export function useClearPriorityPick(groupId: number) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => groupService.clearPriorityPick(groupId),
    onSuccess: (progress) => {
      qc.setQueryData(['groups', groupId, 'participation'], progress)
      // Withdrawing a promotion changes what the next draw may render.
      qc.invalidateQueries({ queryKey: ['groups', groupId, 'albums'] })
    },
  })
}

export function useGroupStats(groupId: number) {
  return useQuery({
    queryKey: ['groups', groupId, 'stats'],
    queryFn: () => groupService.getStats(groupId),
    enabled: !!groupId,
    staleTime: 2 * 60 * 1000, // 2 minutes — stats are computed and change only on album/review events
  })
}

export function useGroupAlbumHighlights(groupId: number) {
  return useQuery({
    // Nested under 'stats' so anything invalidating group stats refreshes these too.
    queryKey: ['groups', groupId, 'stats', 'albums'],
    queryFn: () => groupService.getAlbumHighlights(groupId),
    enabled: !!groupId,
    staleTime: 2 * 60 * 1000,
  })
}

export function useCreateGroup() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (data: GroupCreate) => groupService.create(data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['groups', 'mine'] }),
  })
}

export function useJoinGroup() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (groupId: number) => groupService.join(groupId),
    onSuccess: (_data, groupId) => {
      qc.invalidateQueries({ queryKey: ['groups', 'mine'] })
      // Refresh the joined group (role, members, albums) so pages update in place
      qc.invalidateQueries({ queryKey: ['groups', groupId] })
    },
  })
}

export function useRemoveMember() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ groupId, userId }: { groupId: number; userId: number }) =>
      groupService.removeMember(groupId, userId),
    onSuccess: (_data, { groupId }) =>
      qc.invalidateQueries({ queryKey: ['groups', groupId, 'members'] }),
  })
}

export function useAddMember(groupId: number) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (userId: number) => groupService.addMember(groupId, userId),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['groups', groupId, 'members'] }),
  })
}

export function useUpdateMemberRole(groupId: number) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ userId, role }: { userId: number; role: string }) =>
      groupService.updateMemberRole(groupId, userId, role),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['groups', groupId, 'members'] }),
  })
}

export function useUpdateGroup(groupId: number) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (data: GroupModify) => groupService.update(groupId, data),
    onSuccess: (updated) => {
      qc.setQueryData(['groups', groupId], updated)
      qc.invalidateQueries({ queryKey: ['groups', 'mine'] })
      // Settings changes can flip mode-dependent data (shared spin vs deals,
      // pool count semantics) — refresh everything scoped to this group
      qc.invalidateQueries({ queryKey: ['groups', groupId] })
    },
  })
}

export function useDeleteGroup() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (groupId: number) => groupService.delete(groupId),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['groups', 'mine'] }),
  })
}

export function useSendInvitation(groupId: number) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (invitee: InvitationCreate) => invitationService.send(groupId, invitee),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['groups', groupId, 'invitations'] }),
  })
}

export function useInvitation(token: string) {
  return useQuery({
    queryKey: ['invitations', token],
    queryFn: () => invitationService.getByToken(token),
    enabled: !!token,
    retry: false,
  })
}

export function useMyPendingInvitations(enabled: boolean = true) {
  return useQuery({
    queryKey: ['invitations', 'pending'],
    queryFn: () => invitationService.getMyPending(),
    enabled,
    // No polling — fetches on mount and on window focus (tab return).
    // Polling was removed to allow Neon compute to auto-suspend between requests.
  })
}

export function useAcceptInvitation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (token: string) => invitationService.accept(token),
    onSuccess: (inv) => {
      qc.invalidateQueries({ queryKey: ['invitations', 'pending'] })
      qc.invalidateQueries({ queryKey: ['groups', inv.group_id, 'members'] })
      qc.invalidateQueries({ queryKey: ['groups', 'mine'] })
    },
  })
}

export function useDeclineInvitation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (token: string) => invitationService.decline(token),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['invitations', 'pending'] }),
  })
}

export function useGroupPendingInvitations(groupId: number, enabled: boolean) {
  return useQuery({
    queryKey: ['groups', groupId, 'invitations'],
    queryFn: () => invitationService.list(groupId),
    enabled: enabled && !!groupId,
  })
}

export function useRevokeInvitation(groupId: number) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (invitationId: number) => invitationService.revoke(groupId, invitationId),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['groups', groupId, 'invitations'] }),
  })
}

export function useGroupInviteLink(groupId: number, enabled: boolean) {
  return useQuery({
    queryKey: ['groups', groupId, 'invite-link'],
    queryFn: () => inviteLinkService.get(groupId),
    enabled: enabled && !!groupId,
    retry: false,
  })
}

export function useCreateOrRotateInviteLink(groupId: number) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => inviteLinkService.createOrRotate(groupId),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['groups', groupId, 'invite-link'] }),
  })
}

export function useRevokeInviteLink(groupId: number) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => inviteLinkService.revoke(groupId),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['groups', groupId, 'invite-link'] }),
  })
}

export function useInviteLink(token: string) {
  return useQuery({
    queryKey: ['invite-links', token],
    queryFn: () => inviteLinkService.getByToken(token),
    enabled: !!token,
    retry: false,
  })
}

export function useAcceptInviteLink() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (token: string) => inviteLinkService.accept(token),
    onSuccess: (link) => {
      qc.invalidateQueries({ queryKey: ['groups', link.group_id, 'members'] })
      qc.invalidateQueries({ queryKey: ['groups', 'mine'] })
    },
  })
}
