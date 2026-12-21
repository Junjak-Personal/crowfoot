import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { DemoApp } from './App.tsx'

const container = document.getElementById('root')
if (!container) {
  throw new Error('Missing #root mount node')
}

createRoot(container).render(
  <StrictMode>
    <DemoApp />
  </StrictMode>,
)
