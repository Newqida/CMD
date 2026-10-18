'use client'

import RecordForm from '@/components/RecordForm'
import { SCRIPT_FIELDS } from '@/lib/recordForms'

interface Script {
  id:          number
  title:       string
  description: string | null
  content:     string
  language:    string
  tags:        string[]
}

export default function EditForm({ script }: { script: Script }) {
  return (
    <RecordForm fields={SCRIPT_FIELDS} endpoint={`/api/scripts/${script.id}`} method="PATCH" backTo="/scripts" submitKey="form.saveScript"
      initial={{ title: script.title, description: script.description ?? '', content: script.content, language: script.language, tags: script.tags.join(', ') }} />
  )
}
