import { Button, Menu } from '@mantine/core'

export function RepertoireMenu({ name, disabled, rename, replace, remove }: {
  name: string
  disabled: boolean
  rename(): void
  replace(): void
  remove(): void
}) {
  return (
    <Menu position="bottom-end" width="10rem" radius={10} shadow="var(--shadow)">
      <Menu.Target>
        <Button size="sm" className="repertoire-menu" disabled={disabled} aria-label={`Manage ${name}`}>⋯</Button>
      </Menu.Target>
      <Menu.Dropdown aria-label={`Manage ${name}`}>
        <Menu.Item onClick={rename}>Rename</Menu.Item>
        <Menu.Item onClick={replace}>Replace…</Menu.Item>
        <Menu.Item color="var(--danger)" onClick={remove}>Remove</Menu.Item>
      </Menu.Dropdown>
    </Menu>
  )
}
