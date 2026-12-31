import { version, name as packageName } from '../../package.json';
import { InfoModal, HistoryModal, ExportDialog, IncludeHistoryDialog, AuthModal, ShareProjectModal } from './dialogs';

// Dialogs about the project and the account. Each of the dialog props holds
// what opens and closes that dialog.
const ProjectDialogs = ({
  auth, sbProject, store, storageType, cloudOwnerId, isConverting, onSignOut,
  info, historyLog, exportChoice, includeHistory, account, share,
}) => {
  const { projectId, tasks, history, restoreToEntry, canRestoreEntry } = store;

  return (
    <>
      <InfoModal show={info.show} onClose={info.onClose} version={version} packageName={packageName} />
      <HistoryModal show={historyLog.show} onClose={historyLog.onClose} history={history} tasks={tasks} storageType={storageType} onRestoreTo={restoreToEntry} canRestoreTo={isConverting ? () => false : canRestoreEntry} />
      <ExportDialog {...exportChoice} />
      <IncludeHistoryDialog show={includeHistory.show} onClose={includeHistory.onClose} onConfirm={includeHistory.onConfirm} />

      <AuthModal show={account.show} onClose={account.onClose}
        user={auth.user} profile={auth.profile} mfaRequired={auth.mfaRequired} passwordRecovery={auth.passwordRecovery}
        onCheckEmail={auth.checkEmailExists} onSignIn={auth.signInWithPassword} onSignUp={auth.signUp}
        onSignOut={onSignOut}
        onResetPassword={auth.resetPasswordForEmail} onUpdatePassword={auth.updatePassword}
        onUpdateProfile={auth.updateProfile}
        onGetMfaFactors={auth.getMfaFactors} onVerifyMfa={auth.verifyMfa}
        onRetryMfaCheck={auth.mfaCheckFailed ? auth.retryMfaCheck : undefined}
      />

      <ShareProjectModal show={share.show} onClose={share.onClose}
        projectId={projectId} ownerId={cloudOwnerId} currentUserId={auth.user?.id}
        onGetOwnerProfile={sbProject.getProfileById}
        onGetMembers={sbProject.getMembers} onInvite={sbProject.inviteMember} onRemoveMember={sbProject.removeMember}
        onUpdateMemberRole={sbProject.updateMemberRole} onTransferOwnership={sbProject.transferOwnership}
        onGetPendingInvites={sbProject.getPendingInvites} onRemovePendingInvite={sbProject.removePendingInvite}
        onUpdatePendingInviteRole={sbProject.updatePendingInviteRole} onResendInvite={sbProject.resendInvite} />
    </>
  );
};

export default ProjectDialogs;
