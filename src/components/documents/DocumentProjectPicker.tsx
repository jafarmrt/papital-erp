import { SearchableSelect } from '../SearchableSelect';
import { projectLabelOf } from '../../lib/transactions/documentProject';
import { PICK_LIST_URLS, type ProjectPick } from '../../lib/permissions/pickLists';

interface DocumentProjectPickerProps {
  id?: string;
  ariaLabel?: string;
  project: { id: number; label: string } | null;
  onChange: (project: { id: number; label: string } | null) => void;
  disabled?: boolean;
}

const optionOf = (p: ProjectPick) => {
  const cancelled = p.status === 'cancelled';
  return { value: p.id, label: `${projectLabelOf(p)}${cancelled ? ' - لغوشده' : ''}`, disabled: cancelled };
};

/**
 * v12 (full review fixes, package 11): the production project a sale is for, on the invoice form and on a recorded
 * invoice. It searches the project pick list by title, code and customer; the server takes no cancelled project, so one is
 * listed but not chosen.
 */
export function DocumentProjectPicker({ id, ariaLabel, project, onChange, disabled }: DocumentProjectPickerProps) {
  return (
    <SearchableSelect
      id={id}
      ariaLabel={ariaLabel}
      className="w-full"
      disabled={disabled}
      fetchUrl={PICK_LIST_URLS.projects}
      mapResultToOption={optionOf}
      value={project?.id ?? ''}
      valueLabel={project?.label || undefined}
      onChange={(value, raw: ProjectPick | undefined) => onChange(value ? { id: Number(value), label: raw ? projectLabelOf(raw) : project?.label ?? '' } : null)}
      placeholder="بی پروژه"
    />
  );
}
