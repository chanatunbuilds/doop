import { useId, useState } from 'react'
import type { Notice, NoticeDetails } from '../lib/store'
import { useT } from '../lib/i18n'
import { AppIcon } from './ui/brand-mark'
import { Button } from './ui/button'
import { Textarea } from './ui/textarea'
import { Modal, ModalActions, ModalLede, ModalTitle } from './ui/modal'
import { Toast, ToastAction, ToastSpinner } from './ui/toast'

/** Keep expanded details open even after the transient notice expires. */
export function NoticeToast({ notice }: { notice: Notice | null }) {
  const t = useT()
  const fieldId = useId()
  const [details, setDetails] = useState<NoticeDetails | null>(null)
  return (
    <>
      {notice && !details && (
        <Toast>
          {notice.busy && <ToastSpinner />}
          <span className="min-w-0">{notice.text}</span>
          {notice.details && (
            <ToastAction onClick={() => setDetails(notice.details ?? null)}>{t('common.details')}</ToastAction>
          )}
        </Toast>
      )}
      {details && (
        <Modal size="lg" className="p-6 sm:p-8" onClose={() => setDetails(null)}>
          <div className="flex items-start gap-4">
            <span className="shrink-0">
              <AppIcon brand="pdf" size={48} />
            </span>
            <div className="min-w-0">
              <ModalTitle className="text-title leading-tight">{details.title}</ModalTitle>
              <ModalLede className="mt-2 max-w-md">{t('panels.exportPrintDetailsLede')}</ModalLede>
            </div>
          </div>
          <div className="mt-6">
            <label htmlFor={fieldId} className="block text-copy font-medium text-ink">
              {t('panels.exportPrintPreflight')}
            </label>
            <p className="mt-1 mb-3 text-body text-ink-soft">{t('panels.exportPrintPreflightHint')}</p>
            <Textarea
              id={fieldId}
              readOnly
              value={details.items.map((item) => `• ${item}`).join('\n\n')}
              className="min-h-48 resize-y bg-paper p-4 text-copy leading-relaxed md:text-copy/6"
            />
          </div>
          <ModalActions className="mt-5">
            <Button onClick={() => setDetails(null)}>{t('common.close')}</Button>
          </ModalActions>
        </Modal>
      )}
    </>
  )
}
