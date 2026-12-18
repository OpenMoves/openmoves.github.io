// How Mantine's controls look here: our colours, sizes and corners. Each control has one look on
// every page; pages choose a size and a variant, and never restyle one.
import {
  Button, Checkbox, createTheme, defaultVariantColorsResolver, MantineProvider, NativeSelect, Radio, SegmentedControl, Switch, TextInput,
  Textarea, type CSSVariablesResolver, type VariantColorsResolver,
} from '@mantine/core'
import type { ReactNode } from 'react'
import './layers.css'
import '@mantine/core/styles/UnstyledButton.layer.css'
import '@mantine/core/styles/Button.layer.css'
import '@mantine/core/styles/FloatingIndicator.layer.css'
import '@mantine/core/styles/SegmentedControl.layer.css'
import '@mantine/core/styles/Input.layer.css'
import '@mantine/core/styles/InlineInput.layer.css'
import '@mantine/core/styles/Checkbox.layer.css'
import '@mantine/core/styles/Radio.layer.css'
import '@mantine/core/styles/Switch.layer.css'
import '@mantine/core/styles/Popover.layer.css'
import '@mantine/core/styles/Menu.layer.css'
import '@mantine/core/styles/Tooltip.layer.css'
import '@mantine/core/styles/CloseButton.layer.css'
import './controls.css'

/** filled: the main action (red when it deletes). light: switched on. subtle: no border. */
const colors: VariantColorsResolver = (input) => {
  const base = defaultVariantColorsResolver(input)
  if (input.variant === 'filled') return { ...base, color: 'var(--on-accent)' }
  if (input.variant === 'light') return { ...base, border: '1px solid var(--accent)' }
  if (input.variant === 'subtle') return { ...base, color: 'var(--text)', hover: 'var(--surface-2)' }
  return base
}

const theme = createTheme({
  primaryColor: 'green',
  defaultRadius: 8,
  fontFamily: 'var(--font)',
  fontSizes: { xs: '0.78rem', sm: '0.88rem', md: '1rem' },
  fontWeights: { medium: '550' },
  variantColorResolver: colors,
  components: {
    Button: Button.extend({ defaultProps: { variant: 'default', size: 'md' } }),
    Checkbox: Checkbox.extend({ defaultProps: { size: 'xs', radius: 4 } }),
    NativeSelect: NativeSelect.extend({ defaultProps: { size: 'sm' } }),
    Radio: Radio.extend({ defaultProps: { size: 'xs' } }),
    SegmentedControl: SegmentedControl.extend({ defaultProps: { size: 'sm', transitionDuration: 120 } }),
    Switch: Switch.extend({ defaultProps: { size: 'sm', withThumbIndicator: false } }),
    TextInput: TextInput.extend({ defaultProps: { size: 'md' } }),
    Textarea: Textarea.extend({ defaultProps: { size: 'sm' } }),
  },
})

/** Mantine's names for the colours in styles.css, which follow the system's light or dark theme. */
const variables: CSSVariablesResolver = () => {
  const shared = {
    '--mantine-color-text': 'var(--text)',
    '--mantine-color-dimmed': 'var(--muted)',
    '--mantine-color-placeholder': 'var(--muted)',
    '--mantine-color-disabled': 'var(--surface-2)',
    '--mantine-color-disabled-color': 'var(--faint)',
    '--mantine-color-disabled-border': 'var(--border)',
    '--mantine-color-default': 'var(--surface)',
    '--mantine-color-default-hover': 'var(--surface-2)',
    '--mantine-color-default-color': 'var(--text)',
    '--mantine-color-default-border': 'var(--border)',
    '--mantine-color-error': 'var(--danger)',
    '--mantine-color-green-filled': 'var(--accent)',
    '--mantine-color-green-filled-hover': 'var(--accent-strong)',
    '--mantine-color-green-light': 'var(--accent-soft)',
    '--mantine-color-green-light-hover': 'var(--accent-soft)',
    '--mantine-color-green-light-color': 'var(--accent)',
    '--mantine-color-red-filled': 'var(--danger)',
    '--mantine-color-red-filled-hover': 'color-mix(in srgb, var(--danger) 85%, #000)',
    '--mantine-color-red-outline': 'var(--danger)',
    '--mantine-color-red-outline-hover': 'var(--danger-soft)',
  }
  return {
    variables: {},
    light: {
      ...shared,
      '--mantine-color-black': 'var(--text)',
      '--mantine-color-gray-1': 'var(--surface-2)',
      '--mantine-color-gray-2': 'var(--border)',
      '--mantine-color-gray-3': 'var(--surface-3)',
      '--mantine-color-gray-4': 'var(--border)',
      '--mantine-color-gray-7': 'var(--muted)',
    },
    dark: {
      ...shared,
      '--mantine-color-dark-1': 'var(--muted)',
      '--mantine-color-dark-4': 'var(--border)',
      '--mantine-color-dark-5': 'var(--surface-3)',
      '--mantine-color-dark-6': 'var(--surface)',
      '--mantine-color-dark-8': 'var(--surface-2)',
    },
  }
}

export function Theme({ children }: { children: ReactNode }) {
  return (
    <MantineProvider theme={theme} cssVariablesResolver={variables} defaultColorScheme="auto" deduplicateCssVariables={false}>
      {children}
    </MantineProvider>
  )
}
