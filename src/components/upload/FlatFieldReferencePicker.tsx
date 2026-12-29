import { useCallback, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useLanguage } from '@/contexts/useLanguage';
import {
  FLAT_FIELD_REFERENCE_EXTENSIONS,
  referenceProblem,
} from '@/lib/flatField';

interface FlatFieldReferencePickerProps {
  references: File[];
  onChange: (references: File[]) => void;
}

/** Two folders can hold a file of the same name and size (ND2 files of one
 *  protocol are equally long), one per laser line or day. */
const fileKey = (f: File): string => `${f.name}-${f.size}-${f.lastModified}`;

/** Picks the fluorescent-solution images an illumination correction needs.
 *  The list belongs to the caller; a refused file is named here and left out. */
const FlatFieldReferencePicker = ({
  references,
  onChange,
}: FlatFieldReferencePickerProps) => {
  const { t } = useLanguage();
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const add = useCallback(
    (picked: File[]) => {
      let next = references;
      let problem: string | null = null;
      for (const f of picked) {
        if (next.some(r => fileKey(r) === fileKey(f))) {
          continue;
        }
        const refusal = referenceProblem(f, next.length);
        if (refusal) {
          // The first refusal is shown; the rest are the same kind of mistake.
          problem ??= String(t(refusal.key, refusal.params));
          continue;
        }
        next = [...next, f];
      }
      onChange(next);
      setError(problem);
    },
    [references, onChange, t]
  );

  return (
    <div className="space-y-2 rounded-md border p-3">
      <input
        ref={input}
        data-testid="flat-field-input"
        type="file"
        multiple
        accept={FLAT_FIELD_REFERENCE_EXTENSIONS.join(',')}
        className="hidden"
        onChange={e => {
          add(Array.from(e.target.files ?? []));
          // Picking the same file again must fire onChange again.
          e.target.value = '';
        }}
      />
      <Button
        type="button"
        variant="outline"
        size="sm"
        data-testid="flat-field-pick"
        onClick={() => input.current?.click()}
      >
        {t('images.flatField.pick')}
      </Button>
      <p className="text-xs text-muted-foreground">
        {t('images.flatField.pickHint')}
      </p>
      {references.length > 0 && (
        <ul className="space-y-1">
          {references.map(f => (
            <li
              key={fileKey(f)}
              data-testid="flat-field-file"
              className="flex items-center justify-between gap-2 text-xs"
            >
              <span className="truncate">{f.name}</span>
              <button
                type="button"
                aria-label={String(
                  t('images.flatField.remove', { name: f.name })
                )}
                className="p-0.5 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300"
                onClick={() => onChange(references.filter(r => r !== f))}
              >
                <X className="h-3 w-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p
          data-testid="flat-field-error"
          className="text-xs text-amber-600 dark:text-amber-500"
        >
          {error}
        </p>
      )}
      {references.length === 0 && (
        <p className="text-xs text-amber-600 dark:text-amber-500">
          {t('images.flatField.needReference')}
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        {t('images.flatField.stillImages')}
      </p>
    </div>
  );
};

export default FlatFieldReferencePicker;
