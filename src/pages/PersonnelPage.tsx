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
    <div className="p-4 md:p-6 space-y-6 max-w-7xl mx-auto font-farsi text-slate-800 dir-rtl">
      {/* Top Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white p-5 rounded-2xl border border-slate-200/80 shadow-2xs">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="p-2.5 bg-blue-50 text-blue-600 rounded-xl">
              <Users size={24} />
            </div>
            <div>
              <h1 className="text-xl font-black text-slate-900">مدیریت پرسنل و منابع انسانی</h1>
              <p className="text-xs text-slate-500 mt-0.5">
                ثبت، ویرایش و مشاهده شناسنامه کامل پرسنل، حساب‌های مالی، مهارت‌ها و وضعیت همکاری
              </p>
            </div>
          </div>
        </div>

        {canManage && (
        <div className="flex items-center gap-2.5 shrink-0 flex-wrap">
          <button
            onClick={() => setShowExcelModal(true)}
            className="px-4 py-2.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200/80 rounded-xl text-xs font-bold transition-all shadow-2xs flex items-center justify-center gap-2 cursor-pointer"
          >
            <FileSpreadsheet size={18} className="text-emerald-600" />
            <span>ورود و خروجی اکسل</span>
          </button>

          <button
            onClick={handleOpenAddModal}
            className="px-4 py-2.5 bg-blue-600 hover:bg-blue-700 active:scale-98 text-white rounded-xl text-xs font-bold transition-all shadow-md flex items-center justify-center gap-2 cursor-pointer shrink-0"
          >
            <UserPlus size={18} />
            <span>ثبت پرسنل جدید</span>
          </button>
        </div>
        )}
      </div>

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

