import { useEffect } from 'react'

/** «Título · Migra» in the browser tab while the page is shown. */
export function useDocumentTitle(title: string | null | undefined): void {
  useEffect(() => {
    document.title = title ? `${title} · Migra` : 'Migra'
  }, [title])
}
