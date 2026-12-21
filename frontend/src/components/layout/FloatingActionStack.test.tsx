import { describe, it, expect, beforeEach, vi } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithProviders } from '../../test/renderWithProviders'
import FloatingActionStack from './FloatingActionStack'

vi.mock('../../hooks/useFooterOffset', () => ({ useFooterOffset: () => 0 }))

const STORAGE_KEY = 'spinshare:floating-actions-collapsed'

function renderStack(attention = false) {
  return renderWithProviders(
    <FloatingActionStack attention={attention} pinned={<button>Chat</button>}>
      <button>Nominate</button>
    </FloatingActionStack>,
  )
}

const nominate = () => screen.queryByRole('button', { name: 'Nominate' })

describe('FloatingActionStack', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  it('starts expanded', () => {
    renderStack()
    expect(nominate()).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Hide actions' })).toHaveAttribute('aria-expanded', 'true')
  })

  it('collapses and expands the actions, remembering the choice', async () => {
    const user = userEvent.setup()
    renderStack()

    await user.click(screen.getByRole('button', { name: 'Hide actions' }))
    await waitFor(() => expect(nominate()).not.toBeInTheDocument())
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe('true')

    await user.click(screen.getByRole('button', { name: 'Show actions' }))
    expect(await screen.findByRole('button', { name: 'Nominate' })).toBeInTheDocument()
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe('false')
  })

  it('keeps the pinned action visible while collapsed', async () => {
    const user = userEvent.setup()
    renderStack()

    await user.click(screen.getByRole('button', { name: 'Hide actions' }))
    await waitFor(() => expect(nominate()).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Chat' })).toBeInTheDocument()
  })

  it('starts collapsed when that was the remembered choice', () => {
    window.localStorage.setItem(STORAGE_KEY, 'true')
    renderStack()
    expect(nominate()).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Show actions' })).toBeInTheDocument()
  })

  it('flags attention on the toggle only while collapsed', async () => {
    const user = userEvent.setup()
    renderStack(true)
    const dot = () => document.querySelector('.mantine-Indicator-indicator')

    expect(dot()).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Hide actions' }))
    await waitFor(() => expect(dot()).not.toBeNull())
  })
})
