import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { JudgeGuide } from '../components/JudgeGuide'
import { SignOutButton } from '../components/SignOutButton'
import { PublicModeContext } from '../lib/publicMode'
import { SignIn } from './SignIn'

const render = (smsEnabled: boolean) => renderToStaticMarkup(createElement(SignIn, { status: { enabled: true, smsEnabled, signedIn: false }, onVerified: () => undefined }))

describe('sign-in screen', () => {
  it('offers email only unless SMS is enabled', () => {
    expect(render(false)).not.toContain('role="tablist"')
    expect(render(false)).toContain('autoComplete="email"')
    const both = render(true)
    expect(both).toContain('role="tablist"')
    expect(both).toContain('Text message')
  })
})

describe('public-only controls', () => {
  const signOut = async () => undefined
  it('render nothing in local mode', () => {
    expect(renderToStaticMarkup(createElement(JudgeGuide))).toBe('')
    expect(renderToStaticMarkup(createElement(SignOutButton))).toBe('')
  })

  it('show sign-out and key guidance in public mode, with the admin pointed to Settings', () => {
    const provider = (child: ReturnType<typeof createElement>) => renderToStaticMarkup(createElement(PublicModeContext.Provider, { value: { enabled: true, signOut } }, child))
    expect(provider(createElement(SignOutButton))).toContain('Sign out')
    const admin = provider(createElement(JudgeGuide, { admin: true }))
    expect(admin).toContain('Sarvam')
    expect(admin).toContain('Open Connections')
    expect(provider(createElement(JudgeGuide, { admin: false }))).toContain('Only the group admin')
  })
})
