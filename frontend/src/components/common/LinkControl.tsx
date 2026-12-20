import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { Button, Group, Popover, Stack, TextInput } from '@mantine/core'
import { RichTextEditor } from '@mantine/tiptap'
import { IconLink } from '@tabler/icons-react'
import type { Editor } from '@tiptap/react'
import { normalizeLinkTarget } from '../../utils/links'

interface Props {
  editor: Editor | null
  opened: boolean
  onOpenedChange: (opened: boolean) => void
  /** Shown in the button's tooltip, e.g. "Ctrl+K". */
  shortcut: string
  disabled?: boolean
}

interface Target {
  from: number
  to: number
  /** The text that was there when the popover opened. */
  text: string
  /** Whether the range is an existing link (so it can be removed). */
  isLink: boolean
}

/**
 * The editor's link button: a popover with the link's text and address.
 *
 * Opened with the caret in a link, it edits that link in place — text,
 * address, or removing it. Otherwise it links the selected text, or inserts a
 * new link at the caret. The address is checked against the same rules the
 * renderer uses, so whatever saves here renders as a link.
 */
export default function LinkControl({ editor, opened, onOpenedChange, shortcut, disabled }: Props) {
  const [text, setText] = useState('')
  const [url, setUrl] = useState('')
  const [error, setError] = useState<string | null>(null)
  // Kept while the popover has focus, since the editor's selection is what the
  // user meant when they opened it.
  const target = useRef<Target | null>(null)

  useEffect(() => {
    if (!opened || !editor) return
    const isLink = editor.isActive('link')
    // Inside a link, the whole link is what gets edited.
    if (isLink) editor.chain().extendMarkRange('link').run()
    const { from, to } = editor.state.selection
    const selected = editor.state.doc.textBetween(from, to, ' ')
    target.current = { from, to, text: selected, isLink }
    setText(selected)
    // Selecting a URL and pressing the button links it to itself.
    const selectedUrl = !/\s/.test(selected.trim()) && normalizeLinkTarget(selected) ? selected.trim() : ''
    setUrl(isLink ? String(editor.getAttributes('link').href ?? '') : selectedUrl)
    setError(null)
  }, [opened, editor])

  const close = () => {
    onOpenedChange(false)
    editor?.commands.focus()
  }

  const save = () => {
    const current = target.current
    if (!editor || !current) return
    const href = normalizeLinkTarget(url)
    if (!href) {
      setError('Enter a web address, like example.com')
      return
    }
    const label = text.trim() ? text : url.trim()
    const { from, to } = current

    if (from !== to && label === current.text) {
      // Same text: relink it, keeping any bold or italic inside.
      editor.chain().focus().setTextSelection({ from, to }).setLink({ href }).setTextSelection(to).run()
    } else {
      // New text takes on the formatting where it starts.
      const at = from !== to ? editor.state.doc.nodeAt(from)?.marks : editor.state.doc.resolve(from).marks()
      const marks = (at ?? []).filter((m) => m.type.name !== 'link').map((m) => m.toJSON())
      editor
        .chain()
        .focus()
        .insertContentAt({ from, to }, { type: 'text', text: label, marks: [...marks, { type: 'link', attrs: { href } }] })
        .unsetMark('link')
        .run()
    }
    onOpenedChange(false)
  }

  const remove = () => {
    const current = target.current
    if (!editor || !current) return
    editor
      .chain()
      .focus()
      .setTextSelection({ from: current.from, to: current.to })
      .unsetLink()
      .setTextSelection(current.to)
      .run()
    onOpenedChange(false)
  }

  // No <form>: the editor itself may sit inside one (a review form), and a
  // submit would bubble to it through the portal.
  const onFieldKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Enter') {
      event.preventDefault()
      save()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      close()
    }
  }

  return (
    <Popover
      opened={opened}
      onChange={onOpenedChange}
      position="top-start"
      width={280}
      shadow="md"
      trapFocus
      withArrow
      closeOnEscape={false}
    >
      <Popover.Target>
        <RichTextEditor.Control
          aria-label="Link"
          title={`Link (${shortcut})`}
          active={!!editor?.isActive('link')}
          disabled={disabled}
          onClick={() => onOpenedChange(!opened)}
        >
          <IconLink size={15} />
        </RichTextEditor.Control>
      </Popover.Target>
      <Popover.Dropdown>
        <Stack gap="xs">
          <TextInput
            size="xs"
            label="Text"
            placeholder="Shown instead of the address"
            value={text}
            onChange={(e) => setText(e.currentTarget.value)}
            onKeyDown={onFieldKeyDown}
          />
          <TextInput
            size="xs"
            label="Link"
            placeholder="example.com"
            value={url}
            error={error}
            onChange={(e) => {
              setUrl(e.currentTarget.value)
              setError(null)
            }}
            onKeyDown={onFieldKeyDown}
            data-autofocus
          />
          <Group justify="flex-end" gap="xs">
            {target.current?.isLink && (
              <Button size="xs" variant="subtle" color="gray" onClick={remove}>
                Remove
              </Button>
            )}
            <Button size="xs" color="violet" onClick={save}>
              Save
            </Button>
          </Group>
        </Stack>
      </Popover.Dropdown>
    </Popover>
  )
}
