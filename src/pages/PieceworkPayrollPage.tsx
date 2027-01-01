import { useEffect, useEffectEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Calculator } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { invalidateAfterVoucherChange } from '../hooks/accounting/accountingInvalidation';
import { usePiecework } from '../hooks/usePiecework';
import { PieceworkStatsCards } from '../components/piecework/PieceworkStatsCards';
import { PieceworkTabsNav } from '../components/piecework/PieceworkTabsNav';
import { PieceworkLogsTab } from '../components/piecework/PieceworkLogsTab';
import { PieceworkTasksTab } from '../components/piecework/PieceworkTasksTab';
import { PieceworkRatesTab } from '../components/piecework/PieceworkRatesTab';
import { PieceworkPayrollsTab } from '../components/piecework/PieceworkPayrollsTab';
import { PieceworkProjectCostsTab } from '../components/piecework/PieceworkProjectCostsTab';
import { PieceworkLogModal } from '../components/piecework/PieceworkLogModal';
import { PieceworkTaskModal } from '../components/piecework/PieceworkTaskModal';
import { PieceworkPayrollModal } from '../components/piecework/PieceworkPayrollModal';
import { PieceworkPayslipModal } from '../components/piecework/PieceworkPayslipModal';
import { PieceworkExcelModal } from '../components/piecework/PieceworkExcelModal';
import { PieceworkRateHistoryModal } from '../components/piecework/PieceworkRateHistoryModal';
import { PayrollStatutoryFields } from '../components/piecework/PayrollStatutoryFields';
import { toStorageDate } from '../utils';
import { readsTogether } from '../lib/readState';

export function PieceworkPayrollPage() {
  const {
    payrollStatutory,
    setPayrollStatutory,
    payrollStatutoryGross,
    payrollCommission,
    activeTab,
    setActiveTab,
    tasksList,
    tasksRead,
    customRatesRead,
    payrollsRead,
    logsRead,
    logSummaryRead,
    payrollsList,
    loading,
    loadData,
    reloadAfterPayrollChange,
    logs,
    logsTotal,
    logsFilteredAmount,
    logsPage,
    logsPageCount,
    setLogsPage,
    logsLoading,
    logSummary,
    selectedPersonnelFilter,
    setSelectedPersonnelFilter,
    selectedProjectFilter,
    setSelectedProjectFilter,
    startDateFilter,
    setStartDateFilter,
    endDateFilter,
    setEndDateFilter,
    showAllLogMonths,
    statusFilter,
    setStatusFilter,
    logSearchQuery,
    setLogSearchQuery,
    taskCategoryFilter,
    setTaskCategoryFilter,
    taskSearchQuery,
    setTaskSearchQuery,
    taskStatusFilter,
    handleTaskStatusFilterChange,
    isLogModalOpen,
    setIsLogModalOpen,
    selectedPersonnelForLog,
    setSelectedPersonnelForLog,
    defaultBatchProjectId,
    setDefaultBatchProjectId,
    logDate,
    setLogDate,
    batchLogRows,
    setBatchLogRows,
    editingLog,
    setEditingLog,
    isTaskModalOpen,
    setIsTaskModalOpen,
    isExcelModalOpen,
    setIsExcelModalOpen,
    isHistoryModalOpen,
    selectedTaskForHistory,
    editingTask,
    taskFormData,
    setTaskFormData,
    selectedPersonnelForRates,
    customRatesMap,
    isPayrollModalOpen,
    setIsPayrollModalOpen,
    payrollPersonnelId,
    setPayrollPersonnelId,
    payrollStartDate,
    setPayrollStartDate,
    payrollEndDate,
    setPayrollEndDate,
    payrollBonuses,
    setPayrollBonuses,
    payrollDeductions,
    setPayrollDeductions,
    payrollDeductionsDescription,
    setPayrollDeductionsDescription,
    payrollNotes,
    setPayrollNotes,
    payrollIsPrepayment,
    setPayrollIsPrepayment,
    payrollPrepaymentReason,
    setPayrollPrepaymentReason,
    payrollFixedIncluded,
    payrollFixedRemainingHint,
    payrollAdvance,
    payrollRunningDeduction,
    setPayrollRunningDeduction,
    viewingPayroll,
    viewingPayrollFreshness,
    closePayslip,
    categoriesList,
    taskSelectOptions,
    personnelSelectOptions,
    projectSelectOptions,
    handleTaskChangeInRow,
    suggestedLogRate,
    handleAddLogRow,
    handleRemoveLogRow,
    handleOpenAddLogModal,
    handleOpenEditLogModal,
    handleSaveLogs,
    isSavingLog,
    handleDeleteLog,
    handleOpenAddTaskModal,
    handleOpenEditTaskModal,
    handleSaveTask,
    isSavingTask,
    handleDeleteTask,
    handleRestoreTask,
    handleOpenTaskHistoryModal,
    handleOpenGlobalHistoryModal,
    handleCloseHistoryModal,
    handleDownloadTemplate,
    handleSelectPersonnelForRates,
    handleSaveCustomRate,
    handleOpenPayrollModal,
    payrollPreviewLogs,
    payrollPreviewRead,
    handleGeneratePayroll,
    isSavingPayroll,
    handleViewPayslip,
    handleUpdatePayrollStatus,
    handleDeletePayroll,
    filteredTasks,
    taskCategories,
    canViewPayrolls,
    canSetLogRate
  } = usePiecework();
  // v12: a payslip found by the global search opens here (`?payslip=`); the address is cleared, so the same link opens it again
  const [address, setAddress] = useSearchParams();
  const linkedPayslip = Number(address.get('payslip')) || 0;
  const openLinkedPayslip = useEffectEvent((id: number) => {
    setAddress(current => {
      const next = new URLSearchParams(current);
      next.delete('payslip');
      return next;
    }, { replace: true });
    if (!canViewPayrolls || !Number.isSafeInteger(id) || id < 1) return;
    setActiveTab('payrolls');
    void handleViewPayslip(id);
  });
  useEffect(() => {
    if (linkedPayslip) openLinkedPayslip(linkedPayslip);
  }, [linkedPayslip]);
  const queryClient = useQueryClient();
  // OBS-R2-104: سند تازه فیش، فهرست فیش‌ها و حافظه سندهای حسابداری را تازه می‌کند، نه بارگذاری دوباره کل صفحه
  // (v10.2 package 11 part 5c, TD-1361: the voucher keys include the `piecework` domain of the page)
  const handlePayrollVoucherSynced = () => {
    void invalidateAfterVoucherChange(queryClient);
  };

  return (
    <div className="p-4 md:p-6 space-y-6 max-w-7xl mx-auto font-farsi text-slate-800 dir-rtl">
      {/* Top Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white p-5 rounded-2xl border border-slate-200/80 shadow-2xs">
        <div className="flex items-center gap-2.5">
          <div className="p-2.5 bg-blue-50 text-blue-600 rounded-xl">
            <Calculator size={24} />
          </div>
          <div>
            <h1 className="text-xl font-black text-slate-900">حقوق و دستمزد</h1>
            <p className="text-xs text-slate-500 mt-0.5">
              ثبت روزانه کارکرد، مدیریت عناوین و نرخ‌ها، تسهیم هزینه بر پروژه‌ها و صدور فیش رسمی حقوق
            </p>
          </div>
        </div>
      </div>

      {/* KPI Stats Cards */}
      <PieceworkStatsCards
        totalLoggedAmount={logSummaryRead.known ? logSummary.totalAmount : null}
        pendingLoggedAmount={logSummaryRead.known ? logSummary.pendingAmount : null}
        payrollsCount={payrollsRead.known ? payrollsList.length : null}
        tasksCount={tasksRead.known ? tasksList.length : null}
      />

      {/* Tab Navigation */}
      <PieceworkTabsNav
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        logsCount={logSummaryRead.known ? logSummary.logCount : null}
        tasksCount={tasksRead.known ? tasksList.length : null}
        payrollsCount={payrollsRead.known ? payrollsList.length : null}
        showPayrolls={canViewPayrolls}
      />

      {/* TAB 1: WORK LOGS */}
      {activeTab === 'logs' && (
        <PieceworkLogsTab
          logsList={logs}
          loading={loading || logsLoading}
          read={logsRead}
          pagination={{ page: logsPage, pageCount: logsPageCount, total: logsTotal, totalAmount: logsFilteredAmount, onPageChange: setLogsPage }}
          searchQuery={logSearchQuery}
          onSearchChange={setLogSearchQuery}
          selectedPersonnelFilter={selectedPersonnelFilter}
          onPersonnelFilterChange={setSelectedPersonnelFilter}
          selectedProjectFilter={selectedProjectFilter}
          onProjectFilterChange={setSelectedProjectFilter}
          statusFilter={statusFilter}
          onStatusFilterChange={setStatusFilter}
          startDateFilter={startDateFilter}
          onStartDateChange={setStartDateFilter}
          endDateFilter={endDateFilter}
          onEndDateChange={setEndDateFilter}
          onShowAllMonths={showAllLogMonths}
          personnelSelectOptions={personnelSelectOptions}
          projectSelectOptions={projectSelectOptions}
          onOpenAddModal={handleOpenAddLogModal}
          onEditLog={handleOpenEditLogModal}
          onDeleteLog={handleDeleteLog}
        />
      )}

      {/* TAB 2: TASKS CATALOG */}
      {activeTab === 'tasks' && (
        <PieceworkTasksTab
          tasksList={filteredTasks}
          read={tasksRead}
          categoriesList={categoriesList}
          categoryFilter={taskCategoryFilter}
          onCategoryFilterChange={setTaskCategoryFilter}
          searchQuery={taskSearchQuery}
          onSearchChange={setTaskSearchQuery}
          taskStatusFilter={taskStatusFilter}
          onTaskStatusFilterChange={handleTaskStatusFilterChange}
          onOpenAddTaskModal={handleOpenAddTaskModal}
          onEditTask={handleOpenEditTaskModal}
          onDeleteTask={handleDeleteTask}
          onRestoreTask={handleRestoreTask}
          onOpenTaskHistory={handleOpenTaskHistoryModal}
          onOpenGlobalHistory={handleOpenGlobalHistoryModal}
          onOpenExcelModal={() => setIsExcelModalOpen(true)}
          onDownloadTemplate={() => void handleDownloadTemplate()}
        />
      )}

      {/* TAB 3: CUSTOM PERSONNEL RATES */}
      {activeTab === 'rates' && (
        <PieceworkRatesTab
          personnelSelectOptions={personnelSelectOptions}
          selectedPersonnelForRates={selectedPersonnelForRates}
          onSelectPersonnel={handleSelectPersonnelForRates}
          tasksList={tasksList}
          customRatesMap={customRatesMap}
          ratesRead={readsTogether(tasksRead, customRatesRead)}
          onSaveCustomRate={handleSaveCustomRate}
        />
      )}

      {/* TAB 4: PAYROLLS & SETTLEMENTS */}
      {activeTab === 'payrolls' && canViewPayrolls && (
        <PieceworkPayrollsTab
          payrollsList={payrollsList}
          read={payrollsRead}
          onOpenPayrollModal={handleOpenPayrollModal}
          onViewPayslip={handleViewPayslip}
          onUpdateStatus={handleUpdatePayrollStatus}
          onDeletePayroll={handleDeletePayroll}
          onReload={reloadAfterPayrollChange}
          onVoucherSynced={handlePayrollVoucherSynced}
          personnelSelectOptions={personnelSelectOptions}
        />
      )}

      {/* TAB 5: PROJECT LABOR COSTS */}
      {activeTab === 'project-costs' && (
        <PieceworkProjectCostsTab
          projectCostsSummary={logSummary.projects}
          totalLoggedAmount={logSummary.totalAmount}
          read={logSummaryRead}
        />
      )}

      {/* MODAL 1: CREATE / EDIT WORK LOG */}
      <PieceworkLogModal
        isOpen={isLogModalOpen}
        canSetRate={canSetLogRate}
        onClose={() => setIsLogModalOpen(false)}
        onSubmit={handleSaveLogs}
        editingLog={editingLog}
        setEditingLog={setEditingLog}
        selectedPersonnelForLog={selectedPersonnelForLog}
        setSelectedPersonnelForLog={setSelectedPersonnelForLog}
        defaultBatchProjectId={defaultBatchProjectId}
        setDefaultBatchProjectId={setDefaultBatchProjectId}
        logDate={logDate}
        setLogDate={setLogDate}
        batchLogRows={batchLogRows}
        setBatchLogRows={setBatchLogRows}
        tasksList={tasksList}
        personnelSelectOptions={personnelSelectOptions}
        projectSelectOptions={projectSelectOptions}
        taskSelectOptions={taskSelectOptions}
        onTaskChangeInRow={handleTaskChangeInRow}
        suggestedLogRate={suggestedLogRate}
        onAddLogRow={handleAddLogRow}
        onRemoveLogRow={handleRemoveLogRow}
        isSaving={isSavingLog}
      />

      {/* MODAL 2: CREATE / EDIT TASK */}
      <PieceworkTaskModal
        isOpen={isTaskModalOpen}
        onClose={() => setIsTaskModalOpen(false)}
        onSubmit={handleSaveTask}
        editingTask={editingTask}
        taskFormData={taskFormData}
        setTaskFormData={setTaskFormData}
        isSaving={isSavingTask}
        categories={taskCategories}
      />

      {/* MODAL 3: PAYROLL GENERATION MODAL */}
      <PieceworkPayrollModal
        isOpen={isPayrollModalOpen}
        onClose={() => setIsPayrollModalOpen(false)}
        onSubmit={handleGeneratePayroll}
        personnelSelectOptions={personnelSelectOptions}
        payrollPersonnelId={payrollPersonnelId}
        setPayrollPersonnelId={setPayrollPersonnelId}
        payrollStartDate={payrollStartDate}
        setPayrollStartDate={setPayrollStartDate}
        payrollEndDate={payrollEndDate}
        setPayrollEndDate={setPayrollEndDate}
        payrollBonuses={payrollBonuses}
        setPayrollBonuses={setPayrollBonuses}
        payrollDeductions={payrollDeductions}
        setPayrollDeductions={setPayrollDeductions}
        payrollDeductionsDescription={payrollDeductionsDescription}
        setPayrollDeductionsDescription={setPayrollDeductionsDescription}
        payrollNotes={payrollNotes}
        setPayrollNotes={setPayrollNotes}
        payrollPreviewLogs={payrollPreviewLogs}
        payrollPreviewRead={payrollPreviewRead}
        allowNoLogs={payrollFixedIncluded || payrollCommission.amount > 0}
        commission={payrollCommission}
        fixedRemainingHint={payrollFixedRemainingHint}
        advanceDeduction={payrollAdvance.value}
        setAdvanceDeduction={payrollAdvance.setValue}
        advanceOffer={payrollAdvance}
        runningAccountDeduction={payrollRunningDeduction}
        setRunningAccountDeduction={setPayrollRunningDeduction}
        prepayment={{ isPrepayment: payrollIsPrepayment, setIsPrepayment: setPayrollIsPrepayment, reason: payrollPrepaymentReason, setReason: setPayrollPrepaymentReason }}
        isSaving={isSavingPayroll}
        statutoryEntry={payrollStatutory} statutoryFields={<PayrollStatutoryFields personnelId={payrollPersonnelId} startDate={toStorageDate(payrollStartDate) || ''} endDate={toStorageDate(payrollEndDate) || ''}
          gross={payrollStatutoryGross} commission={payrollCommission.amount} entry={payrollStatutory} onChange={setPayrollStatutory} />}
      />

      {/* MODAL 4: VIEW PAYSLIP & PRINT */}
      <PieceworkPayslipModal
        viewingPayroll={viewingPayroll}
        freshness={viewingPayrollFreshness}
        onClose={closePayslip}
        onUpdateStatus={handleUpdatePayrollStatus}
        onDeletePayroll={handleDeletePayroll}
        onReload={reloadAfterPayrollChange}
      />

      {/* MODAL 5: PIECEWORK TASKS EXCEL IMPORT & EXPORT */}
      <PieceworkExcelModal
        isOpen={isExcelModalOpen}
        onClose={() => setIsExcelModalOpen(false)}
        tasksList={tasksList}
        onSuccess={loadData}
      />

      {/* MODAL 6: TASK RATE HISTORY & AUDIT LOGS */}
      <PieceworkRateHistoryModal
        isOpen={isHistoryModalOpen}
        onClose={handleCloseHistoryModal}
        selectedTask={selectedTaskForHistory}
        onTaskRestored={loadData}
      />
    </div>
  );
}

export default PieceworkPayrollPage;

