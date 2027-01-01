// Shared print-request flow: single copies prompt + single dispatch target.
//
// Used by Gallery (reprint past sessions) and PhotoPreview (post-session print).
// Both previously duplicated the n-up cells math and each had its own copies
// modal; both now route through here and dispatch one event,
// 'session-print-request', which BoothApp.printSessionPhotos handles.

export function nUpCellsPerSheet(nUp: any): number {
  if (!nUp || nUp.mode === 'none') return 1
  if (nUp.mode === 'row-h') return Math.max(1, nUp.cols ?? 1)
  if (nUp.mode === 'row-v') return Math.max(1, nUp.rows ?? 1)
  return Math.max(1, (nUp.cols ?? 1) * (nUp.rows ?? 1))
}

export function sheetsForCopies(copies: number, cells: number): number {
  return Math.max(1, Math.ceil(copies / Math.max(1, cells)))
}

/**
 * Show the copies prompt (Electron has no window.prompt).
 * Resolves with the requested copy count, or null on cancel.
 */
export function promptCopies(container: HTMLElement, cells: number): Promise<number | null> {
  return new Promise((resolve) => {
    const overlay = document.createElement('div')
    overlay.className = 'ui-copies-overlay'
    const cleanup = (result: number | null) => {
      overlay.remove()
      resolve(result)
    }

    const box = document.createElement('div')
    box.className = 'ui-copies-box'

    const title = document.createElement('h3')
    title.textContent = 'How many copies?'
    title.className = 'ui-copies-title'
    box.appendChild(title)

    const sheetsFor = (n: number) => sheetsForCopies(n, cells)
    const hint = document.createElement('p')
    hint.className = 'ui-copies-hint'
    box.appendChild(hint)

    const valueRow = document.createElement('div')
    valueRow.className = 'ui-copies-value-row'
    const minusBtn = document.createElement('button')
    minusBtn.textContent = '−'
    minusBtn.className = 'ui-copies-btn ui-copies-step'
    const value = document.createElement('span')
    value.textContent = '1'
    value.className = 'ui-copies-value'
    const plusBtn = document.createElement('button')
    plusBtn.textContent = '+'
    plusBtn.className = 'ui-copies-btn ui-copies-step'
    valueRow.appendChild(minusBtn)
    valueRow.appendChild(value)
    valueRow.appendChild(plusBtn)
    box.appendChild(valueRow)

    let n = 1
    const update = () => {
      value.textContent = String(n)
      hint.textContent = cells > 1
        ? `${n} requested → ${sheetsFor(n)} sheet${sheetsFor(n) > 1 ? 's' : ''} × ${cells} = ${sheetsFor(n) * cells} copies`
        : `${n} cop${n > 1 ? 'ies' : 'y'}`
    }
    minusBtn.addEventListener('click', () => { n = Math.max(1, n - 1); update() })
    plusBtn.addEventListener('click', () => { n = Math.min(99, n + 1); update() })
    update()

    const choices = document.createElement('div')
    choices.className = 'ui-copies-choices'
    for (const q of [1, 2, 4, 8]) {
      const btn = document.createElement('button')
      btn.textContent = String(q)
      btn.className = 'ui-copies-btn'
      btn.addEventListener('click', () => { n = q; update(); cleanup(n) })
      choices.appendChild(btn)
    }
    box.appendChild(choices)

    const confirmBtn = document.createElement('button')
    confirmBtn.textContent = 'Print'
    confirmBtn.className = 'ui-copies-confirm-btn'
    confirmBtn.addEventListener('click', () => cleanup(n))
    box.appendChild(confirmBtn)

    const cancelBtn = document.createElement('button')
    cancelBtn.textContent = 'Cancel'
    cancelBtn.className = 'ui-copies-cancel-btn'
    cancelBtn.addEventListener('click', () => cleanup(null))
    box.appendChild(cancelBtn)

    overlay.appendChild(box)
    container.appendChild(overlay)
  })
}

/** Ask for copies, then dispatch the unified session print request. */
export async function requestSessionPrint(
  container: HTMLElement,
  sessionId: string,
  printSettings: any,
  onResult?: (ok: boolean, reason?: string) => void
): Promise<void> {
  const cells = nUpCellsPerSheet(printSettings?.nUp)
  const copies = await promptCopies(container, cells)
  if (copies === null) return

  if (onResult) {
    const onEvent = (e: Event) => {
      const detail = (e as CustomEvent).detail || {}
      if (!Array.isArray(detail.sessionIds) || !detail.sessionIds.includes(sessionId)) return
      window.removeEventListener('session-print-result', onEvent)
      onResult(!!detail.ok, detail.reason)
    }
    window.addEventListener('session-print-result', onEvent)
  }
  window.dispatchEvent(new CustomEvent('session-print-request', {
    detail: { sessionId, copies }
  }))
}
