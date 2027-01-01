import React, { useState } from 'react';
import { confirmLeaveIfDirty } from '../hooks/useUnsavedChangesGuard';
import { Workflow, Clock, Layers, UserCheck } from 'lucide-react';
import { useWorkflowDefinitionsQuery } from '../hooks/queries/useWorkflowQueries';
import { WorkflowDesignerCanvas } from '../components/workflow/WorkflowDesignerCanvas';
import { WorkflowSlaAnalyticsTab } from '../components/workflow/WorkflowSlaAnalyticsTab';
import { WorkflowDelegationTab } from '../components/workflow/WorkflowDelegationTab';
import { WorkflowVersionHistoryModal } from '../components/workflow/WorkflowVersionHistoryModal';
import { WorkflowDefinitionList } from '../components/workflow/WorkflowDefinitionList';
import { WorkflowCreateModal } from '../components/workflow/WorkflowCreateModal';
import { readStateOf } from '../lib/readState';
import { PageHeader } from '../components/common/PageHeader';
import { HEADER_SWITCH, headerSwitchButton } from '../components/common/pageHeaderStyles';

export const WorkflowManagementPage: React.FC = () => {
  const definitionsQuery = useWorkflowDefinitionsQuery();
  const { data: definitions, isLoading, refetch } = definitionsQuery;

  const [activeTab, setActiveTab] = useState<'list' | 'designer' | 'sla' | 'delegations'>('list');
  // full review, package 9: another tab takes an unsaved design off the screen
  const openTab = async (tab: 'list' | 'sla' | 'delegations') => { if (await confirmLeaveIfDirty()) setActiveTab(tab); };
  const [selectedDefinitionId, setSelectedDefinitionId] = useState<number | null>(null);
  const [historyDefinition, setHistoryDefinition] = useState<{ id: number; title: string } | null>(null);

  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);

  const handleEditDefinition = (id: number) => {
    setSelectedDefinitionId(id);
    setActiveTab('designer');
  };

  const handleCreated = (id: number) => {
    setIsCreateModalOpen(false);
    handleEditDefinition(id);
    void refetch();
  };

  return (
    <div className="space-y-4">
      <PageHeader icon={Workflow} title="طراح فرایند و گردش کار"
        description="مدیریت الگوها، طراحی گام‌ها و شرط‌ها، تأیید چندامضایی و سنجش مهلت انجام"
        actions={(
          <div className={HEADER_SWITCH}>
            <button type="button" onClick={() => void openTab('list')} aria-pressed={activeTab === 'list'} className={headerSwitchButton(activeTab === 'list')}>
              <Layers className="w-4 h-4" />
              <span>الگوهای گردش کار</span>
            </button>
            <button type="button" onClick={() => void openTab('sla')} aria-pressed={activeTab === 'sla'} className={headerSwitchButton(activeTab === 'sla')}>
              <Clock className="w-4 h-4" />
              <span>مهلت انجام</span>
            </button>
            <button type="button" onClick={() => void openTab('delegations')} aria-pressed={activeTab === 'delegations'} className={headerSwitchButton(activeTab === 'delegations')}>
              <UserCheck className="w-4 h-4" />
              <span>تفویض اختیار</span>
            </button>
          </div>
        )} />

      {/* Tab 1: List of Definitions */}
      {activeTab === 'list' && (
        <WorkflowDefinitionList
          definitions={definitions || []}
          isLoading={isLoading}
          read={readStateOf(definitionsQuery)}
          onCreate={() => setIsCreateModalOpen(true)}
          onEdit={handleEditDefinition}
          onHistory={setHistoryDefinition}
        />
      )}

      {/* Tab 2: Visual Designer Canvas */}
      {activeTab === 'designer' && selectedDefinitionId && (
        <WorkflowDesignerCanvas
          definitionId={selectedDefinitionId}
          onBack={() => void openTab('list').then(() => refetch())}
        />
      )}

      {/* Tab 3: SLA Analytics */}
      {activeTab === 'sla' && <WorkflowSlaAnalyticsTab />}

      {/* Tab 4: Delegations */}
      {activeTab === 'delegations' && <WorkflowDelegationTab />}

      {historyDefinition && (
        <WorkflowVersionHistoryModal
          definitionId={historyDefinition.id}
          title={historyDefinition.title}
          onClose={() => setHistoryDefinition(null)}
        />
      )}

      {isCreateModalOpen && (
        <WorkflowCreateModal onClose={() => setIsCreateModalOpen(false)} onCreated={handleCreated} />
      )}
    </div>
  );
};

export default WorkflowManagementPage;

