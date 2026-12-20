import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import RichText from './RichText'

function renderText(props: Parameters<typeof RichText>[0]) {
  return render(
    <MantineProvider>
      <RichText {...props} />
    </MantineProvider>,
  )
}

describe('RichText', () => {
  it('renders bold and italic as strong and em', () => {
    renderText({ text: '**loud** and *soft*' })
    expect(screen.getByText('loud').tagName).toBe('STRONG')
    expect(screen.getByText('soft').tagName).toBe('EM')
  })

  it('renders markup-looking text literally', () => {
    const { container } = renderText({ text: '<b>not bold</b>' })
    expect(container.querySelector('b')).toBeNull()
    expect(screen.getByText('<b>not bold</b>')).toBeInTheDocument()
  })

  it('highlights resolved mentions inside formatting', () => {
    renderText({ text: '**hey @bob**', mentions: [{ user_id: 2, username: 'bob' }] })
    const mention = screen.getByText('@bob')
    expect(mention.tagName).toBe('SPAN')
    expect(mention.closest('strong')).not.toBeNull()
  })

  it('renders URLs as links that open safely in a new tab', () => {
    renderText({ text: 'try **www.x.com** or https://y.com/a.' })
    const www = screen.getByRole('link', { name: 'www.x.com' })
    expect(www).toHaveAttribute('href', 'https://www.x.com')
    expect(www).toHaveAttribute('target', '_blank')
    expect(www).toHaveAttribute('rel', expect.stringContaining('noopener'))
    expect(www.closest('strong')).not.toBeNull()
    expect(screen.getByRole('link', { name: 'https://y.com/a' })).toHaveAttribute('href', 'https://y.com/a')
  })

  it('does not link non-web schemes', () => {
    renderText({ text: 'javascript:alert(1)' })
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('renders a labelled link showing its label, with the destination on hover', () => {
    renderText({ text: 'see [*this*](test.com)' })
    const anchor = screen.getByRole('link', { name: 'this' })
    expect(anchor).toHaveAttribute('href', 'https://test.com')
    expect(anchor).toHaveAttribute('title', 'https://test.com')
    expect(anchor).toHaveAttribute('target', '_blank')
    expect(anchor.querySelector('em')).not.toBeNull()
  })
})
