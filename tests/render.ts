import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Theme } from '../src/ui/theme'

/** A component's HTML in the site's theme, without the theme's own style element. */
export const renderPage = (page: ReactNode) =>
  renderToStaticMarkup(createElement(Theme, null, page)).replace(/<style[^>]*>.*?<\/style>/gs, '')

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The opening tag of the button with this label: whether it is the main one, disabled, … */
export const button = (html: string, label: string) =>
  html.match(new RegExp(`(<button[^>]*>)(?:(?!</?button).)*?>${escape(label)}<`, 's'))?.[1] ?? ''

/** The label of the chosen option of a row of choices, such as "Mode". */
export const chosen = (html: string, group: string) =>
  html.match(new RegExp(`aria-label="${escape(group)}" role="radiogroup".*?<label[^>]*data-active="true"[^>]*>(?:<[^>]*>)*([^<]*)`, 's'))?.[1]

/** Whether each switch is on, in page order. */
export const switches = (html: string) => (html.match(/<input[^>]*role="switch"[^>]*>/g) ?? []).map((input) => input.includes('checked=""'))
