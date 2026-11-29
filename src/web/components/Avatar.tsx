type Props = { id: string; name: string; state?: 'agree' | 'object' | 'silent' | 'heard' }

export function Avatar({ id, name, state }: Props) {
  let hash = 0
  for (const character of id) hash = (hash * 31 + character.charCodeAt(0)) % 360
  return (
    <span
      className={state ? `avatar is-${state}` : 'avatar'}
      style={{ backgroundColor: `hsl(${hash} 38% 34%)` }}
      aria-hidden="true"
    >
      {[...name][0]?.toLocaleUpperCase()}
    </span>
  )
}
