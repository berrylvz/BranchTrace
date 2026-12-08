import { api } from '../api'
import { PROJECT_KEYS } from '../query-keys'
import type { ProjectDto } from '../types'
import { ConfirmDialog } from './ui'
import type { ActionRunner } from './ui'

export function ArchiveProjectDialog({ project, onAction, onClose }: {
  project: ProjectDto
  onAction: ActionRunner
  onClose: () => void
}) {
  return <ConfirmDialog
    title="Archive Project"
    description={`Archive “${project.title}” and its completed subprojects? They'll move to Archived Projects, and their Calendar history will remain available.`}
    confirmLabel="Archive"
    tone="primary"
    onClose={onClose}
    onConfirm={() => onAction(
      () => api.archiveProject(project.id, project.version),
      (updated) => ({
        message: 'Project archived',
        action: {
          label: 'Undo',
          undoTitle: 'Archive Project',
          onClick: () => void onAction(
            () => api.unarchiveProject(updated.id, updated.version),
            'Archive undone',
            { key: 'undo', invalidate: PROJECT_KEYS },
          ),
        },
      }),
      { key: `project:${project.id}:archive`, invalidate: PROJECT_KEYS },
    )}
  />
}
