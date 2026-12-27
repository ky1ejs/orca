import { useState, useCallback } from 'react';
import { useCreateProject, useCreateTask } from '../../hooks/useGraphQL.js';
import { useNavigation } from '../../navigation/context.js';
import { useWorkspace } from '../../workspace/context.js';
import { usePlatform } from '../../platform/usePlatform.js';

type OnboardingStep = 'welcome' | 'create-project' | 'create-task' | 'open-terminal';

interface OnboardingFlowProps {
  onComplete: () => void;
}

export function OnboardingFlow({ onComplete }: OnboardingFlowProps) {
  const [step, setStep] = useState<OnboardingStep>('welcome');
  const [projectName, setProjectName] = useState('');
  const [projectDescription, setProjectDescription] = useState('');
  const [defaultDirectory, setDefaultDirectory] = useState('');
  const [taskTitle, setTaskTitle] = useState('');
  const [createdProjectId, setCreatedProjectId] = useState<string | null>(null);
  const [createdTaskId, setCreatedTaskId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const platform = usePlatform();
  const { createProject } = useCreateProject();
  const { createTask } = useCreateTask();
  const { navigate } = useNavigation();
  const { currentWorkspace } = useWorkspace();

  const handleCreateProject = useCallback(async () => {
    if (!projectName.trim() || !currentWorkspace) return;
    setCreating(true);
    const result = await createProject({
      name: projectName.trim(),
      description: projectDescription.trim() || undefined,
      defaultDirectory: defaultDirectory.trim() || undefined,
      workspaceId: currentWorkspace.id,
    });
    if (result.data?.createProject) {
      const projectId = result.data.createProject.id;
      setCreatedProjectId(projectId);
      if (defaultDirectory.trim() && platform.kind === 'electron') {
        await platform.orca.projectDir.set(projectId, defaultDirectory.trim());
      }
      setStep('create-task');
    }
    setCreating(false);
  }, [
    platform,
    projectName,
    projectDescription,
    defaultDirectory,
    createProject,
    currentWorkspace,
  ]);

  const handleCreateTask = useCallback(async () => {
    if (!taskTitle.trim() || !createdProjectId) return;
    setCreating(true);
    const result = await createTask({
      title: taskTitle.trim(),
      projectId: createdProjectId,
    });
    if (result.data?.createTask) {
      setCreatedTaskId(result.data.createTask.id);
      setStep('open-terminal');
    }
    setCreating(false);
  }, [taskTitle, createdProjectId, createTask]);

  const handleFinish = useCallback(() => {
    if (createdTaskId && createdProjectId) {
      navigate({
        view: 'task',
        id: createdTaskId,
        projectId: createdProjectId,
        projectName: projectName.trim(),
        taskName: taskTitle.trim(),
      });
    } else if (createdProjectId) {
      navigate({ view: 'project', id: createdProjectId, projectName: projectName.trim() });
    }
    onComplete();
  }, [createdTaskId, createdProjectId, projectName, taskTitle, navigate, onComplete]);

  const stepIndicator = (
    <div className="flex items-center gap-2 mb-8" data-testid="onboarding-steps">
      {(['welcome', 'create-project', 'create-task', 'open-terminal'] as const).map((s, i) => (
        <div key={s} className="flex items-center gap-2">
          <div
            className={`h-2 w-2 rounded-full transition-colors ${
              s === step
                ? 'bg-fg'
                : ['welcome', 'create-project', 'create-task', 'open-terminal'].indexOf(step) > i
                  ? 'bg-fg-muted'
                  : 'bg-surface-hover'
            }`}
          />
          {i < 3 && <div className="h-px w-8 bg-surface-hover" />}
        </div>
      ))}
    </div>
  );

  return (
    <div className="flex flex-1 items-center justify-center p-8" data-testid="onboarding-flow">
      <div className="w-full max-w-lg">
        {stepIndicator}

        {step === 'welcome' && (
          <div data-testid="onboarding-welcome">
            <h1 className="text-heading-xl font-bold text-fg mb-3">Welcome to Orca</h1>
            <p className="text-fg-muted mb-2">
              Orca helps you orchestrate AI agents for your coding projects.
            </p>
            <p className="text-fg-faint text-body-sm mb-8">
              Let&apos;s set up your first project and task. This only takes a minute.
            </p>
            <button
              onClick={() => setStep('create-project')}
              className="px-5 py-2.5 bg-accent hover:bg-accent-hover text-on-accent rounded-md transition-colors font-medium"
              data-testid="onboarding-get-started"
            >
              Get Started
            </button>
            <button
              onClick={onComplete}
              className="ml-3 px-5 py-2.5 text-fg-muted hover:text-fg transition-colors"
              data-testid="onboarding-skip"
            >
              Skip for now
            </button>
          </div>
        )}

        {step === 'create-project' && (
          <div data-testid="onboarding-create-project">
            <h2 className="text-heading-lg font-bold text-fg mb-2">Create a Project</h2>
            <p className="text-fg-muted text-body-sm mb-6">
              A project groups related tasks together. Name it after the repo or codebase you are
              working on.
            </p>
            <div className="space-y-4">
              <div>
                <label className="block text-label-md font-medium text-fg-muted mb-1">
                  Project Name
                </label>
                <input
                  type="text"
                  value={projectName}
                  onChange={(e) => setProjectName(e.target.value)}
                  placeholder="e.g., My App"
                  className="w-full px-3 py-2 bg-surface-inset border border-edge-control rounded-md text-fg placeholder-fg-faint text-label-md focus:outline-none focus:border-edge-control"
                  autoFocus
                  data-testid="onboarding-project-name"
                />
              </div>
              <div>
                <label className="block text-label-md font-medium text-fg-muted mb-1">
                  Description (optional)
                </label>
                <textarea
                  value={projectDescription}
                  onChange={(e) => setProjectDescription(e.target.value)}
                  placeholder="Brief description of the project"
                  className="w-full px-3 py-2 bg-surface-inset border border-edge-control rounded-md text-fg placeholder-fg-faint text-label-md focus:outline-none focus:border-edge-control resize-none"
                  rows={2}
                  data-testid="onboarding-project-description"
                />
              </div>
              {platform.kind === 'electron' && (
                <div>
                  <label className="block text-label-md font-medium text-fg-muted mb-1">
                    Default Directory
                  </label>
                  <input
                    type="text"
                    value={defaultDirectory}
                    onChange={(e) => setDefaultDirectory(e.target.value)}
                    placeholder="e.g., /Users/you/projects/my-app"
                    className="w-full px-3 py-2 bg-surface-inset border border-edge-control rounded-md text-fg placeholder-fg-faint text-label-md focus:outline-none focus:border-edge-control font-mono"
                    data-testid="onboarding-default-dir"
                  />
                </div>
              )}
              <div className="flex gap-3">
                <button
                  onClick={() => setStep('welcome')}
                  className="px-4 py-2 bg-surface-hover hover:bg-surface-hover text-fg text-label-md rounded-md transition-colors"
                >
                  Back
                </button>
                <button
                  onClick={handleCreateProject}
                  disabled={!projectName.trim() || creating}
                  className="px-4 py-2 bg-accent hover:bg-accent-hover disabled:bg-surface-hover disabled:text-fg-faint text-on-accent text-label-md rounded-md transition-colors font-medium"
                  data-testid="onboarding-create-project-btn"
                >
                  {creating ? 'Creating...' : 'Create Project'}
                </button>
              </div>
            </div>
          </div>
        )}

        {step === 'create-task' && (
          <div data-testid="onboarding-create-task">
            <h2 className="text-heading-lg font-bold text-fg mb-2">Create a Task</h2>
            <p className="text-fg-muted text-body-sm mb-6">
              A task is a unit of work for an AI agent. Give it a descriptive title.
            </p>
            <div className="space-y-4">
              <div>
                <label className="block text-label-md font-medium text-fg-muted mb-1">
                  Task Title
                </label>
                <input
                  type="text"
                  value={taskTitle}
                  onChange={(e) => setTaskTitle(e.target.value)}
                  placeholder="e.g., Add user authentication"
                  className="w-full px-3 py-2 bg-surface-inset border border-edge-control rounded-md text-fg placeholder-fg-faint text-label-md focus:outline-none focus:border-edge-control"
                  autoFocus
                  data-testid="onboarding-task-title"
                />
              </div>
              <div className="flex gap-3">
                <button
                  onClick={() => setStep('create-project')}
                  className="px-4 py-2 bg-surface-hover hover:bg-surface-hover text-fg text-label-md rounded-md transition-colors"
                >
                  Back
                </button>
                <button
                  onClick={handleCreateTask}
                  disabled={!taskTitle.trim() || creating}
                  className="px-4 py-2 bg-accent hover:bg-accent-hover disabled:bg-surface-hover disabled:text-fg-faint text-on-accent text-label-md rounded-md transition-colors font-medium"
                  data-testid="onboarding-create-task-btn"
                >
                  {creating ? 'Creating...' : 'Create Task'}
                </button>
              </div>
            </div>
          </div>
        )}

        {step === 'open-terminal' && (
          <div data-testid="onboarding-open-terminal">
            <h2 className="text-heading-lg font-bold text-fg mb-2">You are all set!</h2>
            <p className="text-fg-muted text-body-sm mb-3">
              Your project and task are ready. Head to the task view to open a terminal.
            </p>
            <p className="text-fg-faint text-label-sm mb-8">
              Tip: Use{' '}
              <kbd className="px-1 py-0.5 bg-surface-inset border border-edge-subtle rounded text-fg-muted font-mono text-code-xs">
                {'\u2318'}Enter
              </kbd>{' '}
              to quickly open or restart a terminal. Press{' '}
              <kbd className="px-1 py-0.5 bg-surface-inset border border-edge-subtle rounded text-fg-muted font-mono text-code-xs">
                {'\u2318'}/
              </kbd>{' '}
              to see all keyboard shortcuts.
            </p>
            <button
              onClick={handleFinish}
              className="px-5 py-2.5 bg-accent hover:bg-accent-hover text-on-accent rounded-md transition-colors font-medium"
              data-testid="onboarding-finish"
            >
              Go to Task
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
