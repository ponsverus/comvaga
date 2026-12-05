import { Loader2, Plus } from 'lucide-react';

export default function MobileImagePickerButton({ label, uploading, onClick, lightBackground = false }) {
  const backgroundClass = lightBackground ? 'bg-white' : 'bg-primary';

  return (
    <button
      type="button"
      aria-label={label}
      aria-busy={uploading}
      disabled={uploading}
      onClick={onClick}
      className={`absolute -bottom-1 -right-1 flex h-6 w-6 items-center justify-center rounded-full border-2 border-dark-100 ${backgroundClass} text-black focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-60 sm:hidden`}
    >
      {uploading
        ? <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
        : <Plus aria-hidden="true" className="h-3.5 w-3.5" />}
    </button>
  );
}
