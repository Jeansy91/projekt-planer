// Stacking order of the full-screen dialogs, lowest first. Tailwind needs the complete class names.
const LAYERS = {
  page: 'z-[100]',        // asked by a page itself, every dialog below covers it
  dialog: 'z-[200]',      // opened from a page or the project header
  aboveDialog: 'z-[300]', // follow-up question of a dialog
  teamDialog: 'z-[400]',  // team dialogs of the project view
  confirm: 'z-[500]',     // delete confirmation, can be asked from any other dialog
  account: 'z-[600]',     // login, opens by itself for 2FA or password recovery
};

const BACKDROPS = {
  slate: 'bg-slate-900/40 backdrop-blur-sm',
  black: 'bg-black/40 backdrop-blur-sm',
  blackSharp: 'bg-black/40',
};

// With onBackdropClick the backdrop is its own element behind the panel, which then needs `relative`
const ModalShell = ({ layer, backdrop = 'slate', onBackdropClick, children, ...attributes }) => {
  const frame = `fixed inset-0 ${LAYERS[layer]} flex items-center justify-center`;

  if (onBackdropClick) {
    return (
      <div className={frame} {...attributes}>
        <div className={`absolute inset-0 ${BACKDROPS[backdrop]}`} onClick={onBackdropClick} />
        {children}
      </div>
    );
  }

  return (
    <div className={`${frame} p-4 ${BACKDROPS[backdrop]}`} {...attributes}>
      {children}
    </div>
  );
};

export default ModalShell;
