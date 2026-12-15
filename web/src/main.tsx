import ReactDOM from 'react-dom/client'
import { App } from './app/providers'
import './i18n/config'
import './xt-tokens.css'
import './index.css'
import './xt-design.css'

/**
 * Main React entry point.
 *
 * Runtime configuration is loaded earlier in `bootstrap.ts`; this file only mounts the configured
 * application tree.
 */
ReactDOM.createRoot(document.getElementById('root')!).render(
  <App />,
)
