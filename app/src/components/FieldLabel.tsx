// A form label with an optional short "what it is" after a bar — the same pattern as the inventory forms
// (components/registry/EntityForm.tsx). The hint stays in normal case so it reads as a sentence, not a caption.
export default function FieldLabel({ label, hint, required }: { label: string; hint?: string; required?: boolean }) {
  return (
    <span className="input-label">
      {label}{required ? ' *' : ''}
      {hint && <span className="normal-case tracking-normal text-[11px]"> | {hint}</span>}
    </span>
  )
}
