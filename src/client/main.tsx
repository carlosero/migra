import '@fontsource-variable/inter/wght.css'
import './styles/tokens.css'
import './styles/global.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { ErrorBoundary } from './ui/ErrorBoundary'
import { trackVisibleArea } from './ui/viewport'

const root = document.getElementById('root')
if (!root) throw new Error('Missing #root element')

trackVisibleArea()

createRoot(root).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
)
