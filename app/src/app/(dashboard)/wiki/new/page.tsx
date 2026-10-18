'use client'

import RecordForm from '@/components/RecordForm'
import { ARTICLE_FIELDS } from '@/lib/recordForms'

export default function NewArticlePage() {
  return (
    <RecordForm fields={ARTICLE_FIELDS} endpoint="/api/articles" method="POST" backTo="/wiki" submitKey="form.saveArticle"
      initial={{ title: '', category: 'Linux', content: '', tags: '' }} />
  )
}
