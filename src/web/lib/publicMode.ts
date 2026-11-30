import { createContext, useContext } from 'react'

/** Public mode is off unless the server reports it. Local builds never provide a sign-out. */
export type PublicModeValue = { enabled: boolean; signOut?: () => Promise<void> }

export const PublicModeContext = createContext<PublicModeValue>({ enabled: false })

export const usePublicMode = () => useContext(PublicModeContext)
