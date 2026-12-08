import {
  type KeyboardEvent,
  type Ref,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { PlusIcon } from '../ui/icons'
import styles from './Tasks.module.css'

interface AddFormProps {
  /** Adds what was written; false if there was nothing to add (the text stays). */
  onAdd: (text: string) => boolean
  /** The field, for the «/» and «N» shortcuts. */
  fieldRef?: Ref<HTMLTextAreaElement | null>
}

/** «Añadir…»: one task per line. Intro adds; Mayús+Intro starts another line. */
export function AddForm({ onAdd, fieldRef }: AddFormProps) {
  const [text, setText] = useState('')
  const field = useRef<HTMLTextAreaElement>(null)
  useImperativeHandle<HTMLTextAreaElement | null, HTMLTextAreaElement | null>(
    fieldRef,
    () => field.current,
    [],
  )

  // The field grows with what is written, up to its max-height.
  useLayoutEffect(() => {
    const input = field.current
    if (!input) return
    input.style.height = 'auto'
    if (text.includes('\n') || input.scrollHeight > input.clientHeight) {
      input.style.height = `${input.scrollHeight + 2}px`
    }
  }, [text])

  function submit() {
    if (onAdd(text)) setText('')
    field.current?.focus()
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // While composing (an accent, Japanese…), Intro belongs to the composition.
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    submit()
  }

  return (
    <form
      className={styles.add}
      onSubmit={(event) => {
        event.preventDefault()
        submit()
      }}
    >
      <textarea
        ref={field}
        className={styles.addInput}
        rows={1}
        value={text}
        placeholder="Añadir… (#etiqueta · para el 15/1)"
        aria-label="Añadir pendientes, uno por línea"
        autoComplete="off"
        onChange={(event) => setText(event.target.value)}
        onKeyDown={onKeyDown}
      />
      <button type="submit" className={styles.addButton} aria-label="Añadir">
        <PlusIcon />
      </button>
    </form>
  )
}
