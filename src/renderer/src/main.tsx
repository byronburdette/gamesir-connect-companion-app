// Placeholder renderer: the real UI is built in PLAN.md step 4.
import { createRoot } from 'react-dom/client'

function App() {
  return (
    <main style={{ fontFamily: 'system-ui', padding: 24 }}>
      <h1>GameSir Connect Companion App</h1>
      <p>Skeleton only. The UI arrives in step 4; use the gscca CLI for now.</p>
    </main>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
