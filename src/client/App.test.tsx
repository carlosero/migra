import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Router } from 'wouter'
import { memoryLocation } from 'wouter/memory-location'
import { App } from './App'

function renderAt(path: string) {
  const location = memoryLocation({ path })
  render(
    <Router hook={location.hook}>
      <App />
    </Router>,
  )
}

describe('App', () => {
  it('opens on the provisional screen', () => {
    renderAt('/')
    expect(screen.getByRole('heading', { name: 'Migra' })).toBeInTheDocument()
  })

  it('says when a page does not exist and leads back', () => {
    renderAt('/nada')
    expect(screen.getByRole('heading', { name: 'Esta página no existe' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Volver al inicio' })).toHaveAttribute('href', '/')
  })
})
