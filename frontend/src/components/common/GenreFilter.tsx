import { useState } from 'react'
import {
  Checkbox,
  CloseButton,
  Combobox,
  Group,
  Input,
  InputBase,
  Text,
  useCombobox,
  type BoxProps,
} from '@mantine/core'

interface Props {
  /** The genres that can be picked; pass only ones that match something. */
  options: string[]
  value: string[]
  onChange: (value: string[]) => void
  w?: BoxProps['w']
  style?: React.CSSProperties
}

/**
 * A genre multi-select that stays one compact line however many genres are
 * picked: it summarises the selection ("rock", "3 genres") instead of showing
 * a pill per genre, and picks are made from a searchable checkbox list.
 */
export default function GenreFilter({ options, value, onChange, w, style }: Props) {
  const [search, setSearch] = useState('')
  const combobox = useCombobox({
    onDropdownClose: () => {
      combobox.resetSelectedOption()
      setSearch('')
    },
    onDropdownOpen: () => combobox.focusSearchInput(),
  })

  const selected = new Set(value)
  const toggle = (genre: string) =>
    onChange(selected.has(genre) ? value.filter((g) => g !== genre) : [...value, genre])

  const q = search.trim().toLowerCase()
  const shown = q ? options.filter((g) => g.toLowerCase().includes(q)) : options
  const summary = value.length === 1 ? value[0] : `${value.length} genres`

  return (
    <Combobox store={combobox} onOptionSubmit={toggle} size="xs">
      <Combobox.Target>
        <InputBase
          component="button"
          type="button"
          size="xs"
          pointer
          aria-label="Filter by genre"
          onClick={() => combobox.toggleDropdown()}
          w={w}
          style={style}
          rightSection={
            value.length > 0
              ? <CloseButton size="xs" aria-label="Clear genre filter" onClick={() => onChange([])} />
              : <Combobox.Chevron />
          }
          rightSectionPointerEvents={value.length > 0 ? 'all' : 'none'}
        >
          {value.length > 0
            ? <Text size="xs" truncate>{summary}</Text>
            : <Input.Placeholder>Filter by genre</Input.Placeholder>}
        </InputBase>
      </Combobox.Target>
      <Combobox.Dropdown miw={200}>
        <Combobox.Search
          value={search}
          onChange={(e) => setSearch(e.currentTarget.value)}
          placeholder="Search genres"
        />
        <Combobox.Options mah={240} style={{ overflowY: 'auto' }}>
          {shown.length > 0 ? (
            shown.map((g) => (
              <Combobox.Option key={g} value={g} active={selected.has(g)}>
                <Group gap="xs" wrap="nowrap">
                  <Checkbox
                    checked={selected.has(g)}
                    onChange={() => {}}
                    size="xs"
                    tabIndex={-1}
                    aria-hidden
                    style={{ pointerEvents: 'none' }}
                  />
                  <span>{g}</span>
                </Group>
              </Combobox.Option>
            ))
          ) : (
            <Combobox.Empty>No matching genres</Combobox.Empty>
          )}
        </Combobox.Options>
      </Combobox.Dropdown>
    </Combobox>
  )
}
