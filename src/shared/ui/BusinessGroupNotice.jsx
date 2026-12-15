import { useState } from 'react';
import FullScreenMessageView from '../../feedback/ui/FullScreenMessageView';
import { useFeedbackState } from '../../feedback/useFeedback';

const loadError = {
  type: 'confirm',
  title: 'Erro ao carregar',
  body: 'Falha ao carregar estes dados.',
  variant: 'warning',
  buttonText: 'Tentar novamente',
  cancelText: 'Fechar',
};

function BusinessGroupLoadError({ onRetry }) {
  const { open: feedbackOpen } = useFeedbackState();
  const [dismissed, setDismissed] = useState(false);

  if (dismissed) {
    return (
      <div className="py-8 text-center">
        <button
          type="button"
          onClick={onRetry}
          className="rounded-button border border-primary/50 bg-primary/20 px-5 py-3 text-sm uppercase text-primary hover:bg-primary/30"
        >
          {loadError.buttonText}
        </button>
      </div>
    );
  }

  return (
    <FullScreenMessageView
      open={!feedbackOpen}
      payload={loadError}
      onClose={(confirmed) => {
        if (confirmed) onRetry();
        else setDismissed(true);
      }}
    />
  );
}

export default function BusinessGroupNotice({ status, onRetry }) {
  if (status !== 'loading') return <BusinessGroupLoadError onRetry={onRetry} />;

  return (
    <div className="py-8 text-center" role="status">
      <p className="text-sm text-gray-400">Carregando dados...</p>
    </div>
  );
}
