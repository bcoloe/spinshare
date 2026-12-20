import { useEffect, useState } from 'react'
import {
  Badge,
  Button,
  Divider,
  Group,
  Modal,
  PasswordInput,
  SegmentedControl,
  Skeleton,
  Stack,
  Switch,
  Text,
  TextInput,
  Title,
} from '@mantine/core'
import { useDisclosure } from '@mantine/hooks'
import { useForm } from '@mantine/form'
import { notifications } from '@mantine/notifications'
import { useQueryClient } from '@tanstack/react-query'
import { IconBrandApple, IconBrandSpotify } from '@tabler/icons-react'
import AppShell from '../components/layout/AppShell'
import StatsGrid from '../components/profile/StatsGrid'
import GroupStatsList from '../components/profile/GroupStatsList'
import { useAuth } from '../hooks/useAuth'
import { useMyStats } from '../hooks/useStats'
import { useMyGroups } from '../hooks/useGroups'
import { apiFetch, ApiError } from '../services/apiClient'
import { getSpotifyConnectUrl, disconnectSpotify } from '../services/streamingService'
import { usePlayer } from '../context/PlayerContext'
import { isChatSoundEnabled, setChatSoundEnabled } from '../utils/chatSound'
import { getSpotifyOpenMode, setSpotifyOpenMode, type SpotifyOpenMode } from '../utils/spotifyLinks'

interface EditFormValues {
  username: string
  email: string
  first_name: string
  last_name: string
  name_is_public: boolean
  password: string
  confirmPassword: string
}

function validatePassword(v: string): string | null {
  if (!v) return null
  if (v.length < 8) return 'At least 8 characters required'
  if (v.length > 50) return 'Maximum 50 characters'
  if (!/[A-Z]/.test(v)) return 'Must contain an uppercase letter'
  if (!/[a-z]/.test(v)) return 'Must contain a lowercase letter'
  if (!/[0-9]/.test(v)) return 'Must contain a number'
  if (/\s/.test(v)) return 'Must not contain spaces'
  return null
}

export default function ProfilePage() {
  const { user, logout, refreshUser } = useAuth()
  const qc = useQueryClient()
  const { data: stats, isLoading: statsLoading } = useMyStats()
  const { data: groups } = useMyGroups(user?.username ?? '')
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const { hasAppleMusic, connectAppleMusic, disconnectAppleMusic, preferredService, setPreferredService } = usePlayer()
  const [connectingSpotify, setConnectingSpotify] = useState(false)
  const [disconnectingSpotify, setDisconnectingSpotify] = useState(false)
  const [chatSound, setChatSound] = useState(isChatSoundEnabled)
  const [spotifyOpenMode, setSpotifyOpenModeState] = useState<SpotifyOpenMode>(getSpotifyOpenMode)
  const [connectingApple, setConnectingApple] = useState(false)
  const [disconnectingApple, setDisconnectingApple] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteOpened, { open: openDelete, close: closeDelete }] = useDisclosure(false)

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const spotify = params.get('spotify')
    if (spotify === 'connected') {
      notifications.show({ color: 'green', message: 'Spotify connected successfully' })
      qc.invalidateQueries({ queryKey: ['stats', 'me'] })
    } else if (spotify === 'error') {
      notifications.show({ color: 'red', message: 'Could not connect Spotify — please try again' })
    }
    if (spotify) {
      const clean = new URL(window.location.href)
      clean.searchParams.delete('spotify')
      window.history.replaceState({}, '', clean.toString())
    }
  }, [])

  const handleSpotifyConnect = async () => {
    setConnectingSpotify(true)
    try {
      const url = await getSpotifyConnectUrl()
      window.location.href = url
    } catch {
      notifications.show({ color: 'red', message: 'Could not initiate Spotify connection' })
      setConnectingSpotify(false)
    }
  }

  const handleSpotifyDisconnect = async () => {
    setDisconnectingSpotify(true)
    try {
      await disconnectSpotify()
      await qc.invalidateQueries({ queryKey: ['stats', 'me'] })
      notifications.show({ color: 'green', message: 'Spotify disconnected' })
    } catch {
      notifications.show({ color: 'red', message: 'Could not disconnect Spotify' })
    } finally {
      setDisconnectingSpotify(false)
    }
  }

  const handleAppleMusicConnect = async () => {
    setConnectingApple(true)
    try {
      await connectAppleMusic()
      notifications.show({ color: 'green', message: 'Apple Music connected' })
    } catch {
      notifications.show({ color: 'red', message: 'Could not connect Apple Music' })
    } finally {
      setConnectingApple(false)
    }
  }

  const handleAppleMusicDisconnect = async () => {
    setDisconnectingApple(true)
    try {
      await disconnectAppleMusic()
      notifications.show({ color: 'green', message: 'Apple Music disconnected' })
    } catch {
      notifications.show({ color: 'red', message: 'Could not disconnect Apple Music' })
    } finally {
      setDisconnectingApple(false)
    }
  }

  const form = useForm<EditFormValues>({
    initialValues: {
      username: user?.username ?? '',
      email: user?.email ?? '',
      first_name: user?.first_name ?? '',
      last_name: user?.last_name ?? '',
      name_is_public: user?.name_is_public ?? false,
      password: '',
      confirmPassword: '',
    },
    validate: {
      username: (v) => {
        if (!v.trim()) return 'Required'
        if (v.length < 3 || v.length > 50) return '3–50 characters'
        if (!/^[A-Za-z0-9_-]+$/.test(v)) return 'Only letters, numbers, - and _'
        return null
      },
      email: (v) => (/^\S+@\S+\.\S+$/.test(v) ? null : 'Valid email required'),
      password: validatePassword,
      confirmPassword: (v, values) =>
        values.password && v !== values.password ? 'Passwords do not match' : null,
    },
  })

  const handleSave = async (values: EditFormValues) => {
    setSaving(true)
    try {
      const payload: Record<string, string | null | boolean> = {}
      if (values.username !== user?.username) payload.username = values.username.toLowerCase()
      if (values.email !== user?.email) payload.email = values.email.toLowerCase()
      const newFirstName = values.first_name.trim() || null
      const newLastName = values.last_name.trim() || null
      if (newFirstName !== (user?.first_name ?? null)) payload.first_name = newFirstName
      if (newLastName !== (user?.last_name ?? null)) payload.last_name = newLastName
      if (values.name_is_public !== (user?.name_is_public ?? false)) payload.name_is_public = values.name_is_public
      if (values.password) payload.password = values.password

      if (Object.keys(payload).length === 0) {
        setEditing(false)
        return
      }

      await apiFetch('/users/me', { method: 'PUT', body: JSON.stringify(payload) })
      await Promise.all([
        refreshUser(),
        qc.invalidateQueries({ queryKey: ['stats', 'me'] }),
        qc.invalidateQueries({ queryKey: ['groups', 'mine'] }),
      ])
      notifications.show({ color: 'green', message: 'Profile updated' })
      form.reset()
      setEditing(false)

      // If username changed, re-login is required as the token references the old state.
      // Simple approach: log out and redirect.
      if (payload.username || payload.password) {
        notifications.show({ message: 'Please sign in again with your new credentials' })
        logout()
      }
    } catch (err) {
      const message = err instanceof ApiError ? err.message : 'Update failed'
      notifications.show({ color: 'red', message })
    } finally {
      setSaving(false)
    }
  }

  const handleDeleteAccount = async () => {
    setDeleting(true)
    try {
      await apiFetch('/users/me', { method: 'DELETE' })
      closeDelete()
      notifications.show({ color: 'green', message: 'Account deleted' })
      logout()
    } catch (err) {
      const message = err instanceof ApiError ? err.message : 'Could not delete account'
      notifications.show({ color: 'red', message })
    } finally {
      setDeleting(false)
    }
  }

  const joinedDate = user?.created_at
    ? new Date(user.created_at).toLocaleDateString()
    : '—'

  return (
    <AppShell>
      <Stack gap="xl" maw={560}>
        <div>
          <Group gap="xs" align="center" mb="xs">
            <Title order={3}>Profile</Title>
            {user?.is_admin && (
              <Badge color="orange" variant="light" size="sm">Admin</Badge>
            )}
          </Group>
          <Text size="sm" c="dimmed">Member since {joinedDate}</Text>
        </div>

        {editing ? (
          <form onSubmit={form.onSubmit(handleSave)}>
            <Stack gap="md">
              <TextInput label="Username" {...form.getInputProps('username')} />
              <TextInput label="Email" {...form.getInputProps('email')} />
              <Group gap="sm" grow>
                <TextInput
                  label="First name"
                  placeholder="First name"
                  maxLength={50}
                  {...form.getInputProps('first_name')}
                />
                <TextInput
                  label="Last name"
                  placeholder="Last name"
                  maxLength={50}
                  {...form.getInputProps('last_name')}
                />
              </Group>
              <Switch
                label="Show name publicly"
                description="When on, your name is visible on your public profile. Otherwise it's only visible to members of your groups."
                {...form.getInputProps('name_is_public', { type: 'checkbox' })}
              />
              <PasswordInput
                label="New password"
                description="Leave blank to keep current password"
                autoComplete="new-password"
                {...form.getInputProps('password')}
              />
              {form.values.password && (
                <PasswordInput
                  label="Confirm new password"
                  autoComplete="new-password"
                  {...form.getInputProps('confirmPassword')}
                />
              )}
              <Group gap="xs">
                <Button type="submit" loading={saving} size="sm">Save</Button>
                <Button variant="subtle" size="sm" onClick={() => { form.reset(); setEditing(false) }}>Cancel</Button>
              </Group>
            </Stack>
          </form>
        ) : (
          <Stack gap="sm">
            <Group justify="space-between" align="flex-start">
              <div>
                <Text fw={500}>{user?.username}</Text>
                <Text size="sm" c="dimmed">{user?.email}</Text>
              </div>
              <Button size="xs" variant="light" onClick={() => { form.setValues({ username: user?.username ?? '', email: user?.email ?? '', first_name: user?.first_name ?? '', last_name: user?.last_name ?? '', name_is_public: user?.name_is_public ?? false, password: '', confirmPassword: '' }); setEditing(true) }}>Edit</Button>
            </Group>
            <div>
              <Text size="xs" c="dimmed" mb={2}>Name</Text>
              {(user?.first_name || user?.last_name) ? (
                <Stack gap={2}>
                  <Text size="sm">{[user.first_name, user.last_name].filter(Boolean).join(' ')}</Text>
                  <Text size="xs" c="dimmed">{user?.name_is_public ? 'Visible publicly' : 'Visible to group members only'}</Text>
                </Stack>
              ) : (
                <Text
                  size="sm"
                  c="dimmed"
                  fs="italic"
                  style={{ cursor: 'pointer' }}
                  onClick={() => { form.setValues({ username: user?.username ?? '', email: user?.email ?? '', first_name: '', last_name: '', name_is_public: user?.name_is_public ?? false, password: '', confirmPassword: '' }); setEditing(true) }}
                >
                  Not set — click Edit to add one
                </Text>
              )}
            </div>
          </Stack>
        )}

        <Divider />

        <div>
          <Title order={5} mb="md">Connected services</Title>
          <Stack gap="sm">
            <Group justify="space-between">
              <Group gap="sm">
                <IconBrandSpotify size={20} color="#1DB954" />
                <div>
                  <Text size="sm" fw={500}>Spotify</Text>
                  <Text size="xs" c="dimmed">
                    {stats?.has_spotify ? 'Connected' : 'Not connected'}
                  </Text>
                </div>
              </Group>
              {statsLoading ? (
                <Skeleton w={80} h={28} radius="sm" />
              ) : stats?.has_spotify ? (
                <Button
                  size="xs"
                  variant="subtle"
                  color="red"
                  loading={disconnectingSpotify}
                  onClick={handleSpotifyDisconnect}
                >
                  Disconnect
                </Button>
              ) : (
                <Button
                  size="xs"
                  variant="light"
                  loading={connectingSpotify}
                  onClick={handleSpotifyConnect}
                >
                  Connect
                </Button>
              )}
            </Group>
            <Group justify="space-between">
              <Group gap="sm">
                <IconBrandApple size={20} color="#fc3c44" />
                <div>
                  <Text size="sm" fw={500}>Apple Music</Text>
                  <Text size="xs" c="dimmed">
                    {hasAppleMusic ? 'Connected' : 'Not connected'}
                  </Text>
                </div>
              </Group>
              {hasAppleMusic ? (
                <Button
                  size="xs"
                  variant="subtle"
                  color="red"
                  loading={disconnectingApple}
                  onClick={handleAppleMusicDisconnect}
                >
                  Disconnect
                </Button>
              ) : (
                <Button
                  size="xs"
                  variant="light"
                  loading={connectingApple}
                  onClick={handleAppleMusicConnect}
                >
                  Connect
                </Button>
              )}
            </Group>
            {stats?.has_spotify && hasAppleMusic && (
              <div>
                <Text size="xs" c="dimmed" mb={6}>Preferred playback service</Text>
                <SegmentedControl
                  size="xs"
                  value={preferredService}
                  onChange={(v) => setPreferredService(v as 'spotify' | 'apple_music')}
                  data={[
                    { label: 'Spotify', value: 'spotify' },
                    { label: 'Apple Music', value: 'apple_music' },
                  ]}
                />
              </div>
            )}
            <div>
              <Text size="xs" c="dimmed" mb={6}>Open Spotify links in (this device only)</Text>
              <SegmentedControl
                size="xs"
                value={spotifyOpenMode}
                onChange={(v) => {
                  const mode = v as SpotifyOpenMode
                  setSpotifyOpenMode(mode)
                  setSpotifyOpenModeState(mode)
                }}
                data={[
                  { label: 'Ask each time', value: 'ask' },
                  { label: 'App', value: 'app' },
                  { label: 'Web player', value: 'web' },
                ]}
              />
            </div>
          </Stack>
        </div>

        <Divider />

        <div>
          <Title order={5} mb="md">Notifications</Title>
          <Switch
            label="Chat sound"
            description="Play a short chime when a new chat message arrives. Applies to this device only."
            checked={chatSound}
            onChange={(e) => {
              const enabled = e.currentTarget.checked
              setChatSoundEnabled(enabled)
              setChatSound(enabled)
            }}
          />
        </div>

        <Divider />

        <div>
          <Title order={5} mb="md">All-time stats</Title>
          {statsLoading
            ? <Skeleton h={80} />
            : <StatsGrid stats={stats} isLoading={false} />
          }
        </div>

        <Divider />

        <div>
          <Title order={5} mb="md">Guess accuracy by group</Title>
          <GroupStatsList groups={groups ?? []} />
        </div>

        <Divider />

        <div>
          <Title order={5} mb="xs" c="red">Danger zone</Title>
          <Text size="sm" c="dimmed" mb="md">
            Permanently delete your account and all your data. This cannot be undone.
          </Text>
          <Button color="red" variant="outline" size="xs" onClick={openDelete}>
            Delete account
          </Button>
        </div>

      </Stack>

      <Modal opened={deleteOpened} onClose={closeDelete} title="Delete account" centered>
        <Stack gap="md">
          <Text size="sm">
            Are you sure? This will permanently delete your account. Any albums
            you've nominated that haven't been selected yet will be removed from
            their groups. Albums already selected will remain.
          </Text>
          <Group justify="flex-end" gap="xs">
            <Button variant="subtle" size="sm" onClick={closeDelete}>Cancel</Button>
            <Button color="red" size="sm" loading={deleting} onClick={handleDeleteAccount}>
              Delete my account
            </Button>
          </Group>
        </Stack>
      </Modal>

    </AppShell>
  )
}
