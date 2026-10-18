'use client'

import RecordForm from '@/components/RecordForm'
import { SCRIPT_FIELDS } from '@/lib/recordForms'

export default function NewScriptPage() {
  return (
    <RecordForm fields={SCRIPT_FIELDS} endpoint="/api/scripts" method="POST" backTo="/scripts" submitKey="form.saveScript"
      initial={{ title: '', description: '', content: '', language: 'bash', tags: '' }} />
  )
}
