// Placeholder preload: the typed IPC API is added in PLAN.md step 4.
import { contextBridge } from 'electron'

contextBridge.exposeInMainWorld('gscca', { version: '0.1.0' })
