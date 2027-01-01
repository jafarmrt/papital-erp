import { useState } from 'react';
import { Users, UserPlus, FileSpreadsheet } from 'lucide-react';
import { usePersonnel } from '../hooks/usePersonnel';
import { PersonnelStatsCards } from '../components/personnel/PersonnelStatsCards';
import { PersonnelTable } from '../components/personnel/PersonnelTable';
import { PersonnelFormModal } from '../components/personnel/PersonnelFormModal';
import { PersonnelAccountCloseField } from '../components/personnel/PersonnelAccountCloseField';
import { PayslipSalaryDifferenceNotice } from '../components/personnel/PayslipSalaryDifferenceNotice';
import { PersonnelDetailModal } from '../components/personnel/PersonnelDetailModal';
import { CommissionTermsModal } from '../components/salesCommission/CommissionTermsModal';
import { COMMISSION_MANAGE_PERMISSION } from '../lib/salesCommission/commissionReport';
import { PersonnelExcelModal } from '../components/personnel/PersonnelExcelModal';
import { PERSONNEL_USER_LINK_PERMISSION, usersLinkedToOtherPersonnel } from '../lib/personnel/personnelUserLinks';
import { PERSONNEL_MANAGE_PERMISSION } from '../lib/permissions/personnelPermissions';
import { useAuth, useHasPermission } from '../contexts/AuthContext';
import { PageHeader } from '../components/common/PageHeader';
import { HEADER_BUTTON, HEADER_PRIMARY_BUTTON } from '../components/common/pageHeaderStyles';

export function PersonnelPage() {
  const [showExcelModal, setShowExcelModal] = useState<boolean>(false);
  // OBS-R2-55: every write button asks the key of its API
  const canManage = useHasPermission(PERSONNEL_MANAGE_PERMISSION);
  const canSetCommission = useHasPermission(COMMISSION_MANAGE_PERMISSION);
  const [commissionOf, setCommissionOf] = useState<{ id: number; fullName: string } | null>(null);
  // v11 phase 6.2 (X6): linking a person to an account, or unlinking it, is the server's «مدیریت کاربران» rule
  const canLinkUser = useHasPermission(PERSONNEL_USER_LINK_PERMISSION);
  const { user } = useAuth();
  const {
    personnelList,
    usersList,
    fullListReady,
    fullListFailed,
    usersReady,
    usersFailed,
    payslipSalaryDifferences,
    dismissPayslipSalaryDifferences,
    isLoading,
    listRead,
    searchQuery,
    setSearchQuery,
    statusFilter,
    setStatusFilter,
    resetFilters,
    currentPage,
    setCurrentPage,
    pageSize,
    setPageSize,
    totalPages,
    totalFilteredCount,
    totalAllCount,
    startIndex,
    endIndex,
    paginatedPersonnel,
    showFormModal,
    setShowFormModal,
    editingId,
    showDetailModal,
    setShowDetailModal,
    selectedPersonnel,
    isSaving,
    formData,
    setFormData,
    accountOffer,
    closeAccount,
    setCloseAccount,
    loadData,
    handleOpenAddModal,
    handleOpenEditModal,
    handleSave,
    handleDelete,
    handleViewDetail,
    stats
  } = usePersonnel({ fullListOpen: canManage && showExcelModal, mayCloseAccounts: canLinkUser, ownUserId: user?.id });

  return (
    <div className="space-y-4 font-farsi text-slate-800 dir-rtl">
      <PageHeader icon={Users} title="مشخصات پرسنل"
        description="ثبت، ویرایش و مشاهده شناسنامه کامل پرسنل، حساب‌های مالی، مهارت‌ها و وضعیت همکاری"
        actions={canManage && (
          <>
            <button type="button" onClick={handleOpenAddModal} className={HEADER_PRIMARY_BUTTON}>
              <UserPlus size={16} />
              <span>ثبت پرسنل جدید</span>
            </button>
            <button type="button" onClick={() => setShowExcelModal(true)} className={HEADER_BUTTON}>
              <FileSpreadsheet size={16} className="text-emerald-600" />
              <span>ورود و خروجی اکسل</span>
            </button>
          </>
        )} />

      {/* Stats Cards */}
      <PersonnelStatsCards stats={stats} read={listRead} />

      {/* Personnel Table & Filter Bar */}
      <PersonnelTable
        personnelList={paginatedPersonnel}
        totalFilteredCount={totalFilteredCount}
        totalAllCount={totalAllCount}
        currentPage={currentPage}
        pageSize={pageSize}
        totalPages={totalPages}
        startIndex={startIndex}
        endIndex={endIndex}
        onPageChange={setCurrentPage}
        onPageSizeChange={setPageSize}
        isLoading={isLoading}
        read={listRead}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        statusFilter={statusFilter}
        onStatusFilterChange={setStatusFilter}
        onResetFilters={resetFilters}
        onViewDetail={handleViewDetail}
        onEdit={canManage ? handleOpenEditModal : undefined}
        onDelete={canManage ? handleDelete : undefined}
      />

      {/* Modal 1: Create / Edit Form */}
      <PersonnelFormModal
        isOpen={showFormModal}
        onClose={() => setShowFormModal(false)}
        onSubmit={handleSave}
        editingId={editingId}
        formData={formData}
        setFormData={setFormData}
        usersList={usersList}
        linkedUsers={usersLinkedToOtherPersonnel(personnelList, editingId)}
        linkedUsersState={fullListFailed ? 'failed' : usersFailed ? 'usersFailed' : (fullListReady && usersReady ? 'ready' : 'loading')}
        canLinkUser={canLinkUser}
        storedUserId={editingId === null ? '' : String([selectedPersonnel, ...paginatedPersonnel, ...personnelList].find(p => p?.id === editingId)?.userId ?? '')}
        accountClose={<PersonnelAccountCloseField offer={accountOffer} checked={closeAccount} onChange={setCloseAccount} />}
        isSaving={isSaving}
      />

      <PayslipSalaryDifferenceNotice months={payslipSalaryDifferences} onClose={dismissPayslipSalaryDifferences} />

      {/* Modal 2: View Detail / Dossier */}
      <PersonnelDetailModal
        isOpen={showDetailModal}
        onClose={() => setShowDetailModal(false)}
        personnel={selectedPersonnel}
        onEdit={canManage ? (p) => {
          setShowDetailModal(false);
          handleOpenEditModal(p);
        } : undefined}
        onCommission={canSetCommission ? (p) => setCommissionOf({ id: p.id, fullName: p.fullName }) : undefined}
      />
      {commissionOf && <CommissionTermsModal personnelId={commissionOf.id} fullName={commissionOf.fullName} onClose={() => setCommissionOf(null)} />}

      {/* Modal 3: Excel Import / Export */}
      <PersonnelExcelModal
        isOpen={canManage && showExcelModal}
        onClose={() => setShowExcelModal(false)}
        onSuccess={loadData}
        existingPersonnel={personnelList}
        existingState={fullListFailed ? 'failed' : (fullListReady ? 'ready' : 'loading')}
      />
    </div>
  );
}

export default PersonnelPage;

