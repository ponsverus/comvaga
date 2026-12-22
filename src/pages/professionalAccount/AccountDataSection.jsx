import UsernameField from '../../features/accountIdentity/UsernameField';
import { maskedPrivateValue } from '../../shared/lib/textValues.js';
import { useState } from 'react';

const inputClass = 'w-full bg-transparent px-0 py-2 text-[14px] text-white placeholder-gray-600 outline-none focus:text-white';
const pillInputClass = 'w-full rounded-full border border-gray-800 bg-transparent px-4 py-2 text-center text-[14px] text-white placeholder-gray-600 outline-none focus:border-primary/50 focus:text-white';
const editButtonClass = 'shrink-0 rounded-full bg-primary px-3 py-1 text-[12px] font-normal uppercase text-black transition-colors hover:bg-primary/90 disabled:opacity-50';
const saveButtonClass = 'shrink-0 rounded-full border border-primary/30 px-3 py-1 text-[12px] font-normal uppercase text-primary transition-colors hover:border-primary disabled:cursor-not-allowed disabled:opacity-40';

function DataRow({ label, children, action, last = false }) {
  return (
    <div className={`flex items-start gap-3 px-4 py-3 sm:px-6 ${last ? '' : 'border-b border-gray-800'}`}>
      <span className="w-[74px] shrink-0 py-2 text-[14px] leading-5 text-gray-500 uppercase">{label}</span>
      <div className="min-w-0 flex-1">{children}</div>
      {action}
    </div>
  );
}

function normalizedFieldValue(value) {
  return String(value ?? '');
}

export default function AccountDataSection({
  userId,
  profileName,
  setProfileName,
  savingProfile,
  saveProfileName,
  newEmail,
  setNewEmail,
  savingAccountField,
  saveEmail,
  newPassword,
  setNewPassword,
  confirmPassword,
  setConfirmPassword,
  savePassword,
}) {
  const [isEmailVisible, setIsEmailVisible] = useState(false);
  const [editingFields, setEditingFields] = useState({});
  const [fieldBaselines, setFieldBaselines] = useState({});

  const getFieldValue = (field) => {
    if (field === 'name') return normalizedFieldValue(profileName);
    if (field === 'email') return normalizedFieldValue(newEmail);
    if (field === 'password') return JSON.stringify([newPassword || '', confirmPassword || '']);
    return '';
  };

  const isEditing = (field) => Boolean(editingFields[field]);
  const fieldChanged = (field) => isEditing(field) && fieldBaselines[field] !== getFieldValue(field);

  const startEditing = (field) => {
    if (field === 'email') setIsEmailVisible(true);
    setFieldBaselines((current) => ({ ...current, [field]: getFieldValue(field) }));
    setEditingFields((current) => ({ ...current, [field]: true }));
  };

  const stopEditing = (field) => {
    if (field === 'email') setIsEmailVisible(false);
    setEditingFields((current) => ({ ...current, [field]: false }));
    setFieldBaselines((current) => {
      const next = { ...current };
      delete next[field];
      return next;
    });
  };

  const saveField = async (field, saveFn) => {
    if (!fieldChanged(field)) return;
    const saved = await Promise.resolve(saveFn());
    if (saved !== false) stopEditing(field);
  };

  const editAction = (field, saveFn, saving) => (
    isEditing(field) ? (
      <button type="button" onClick={() => saveField(field, saveFn)} disabled={saving || !fieldChanged(field)} className={`uppercase ${saveButtonClass}`}>
        {saving ? 'Salvando' : 'Salvar'}
      </button>
    ) : (
      <button type="button" onClick={() => startEditing(field)} disabled={saving} className={`uppercase ${editButtonClass}`}>
        Editar
      </button>
    )
  );

  const inputStateClass = (editing) => editing ? '' : 'cursor-default text-gray-300 focus:text-gray-300';

  return (
    <div className="-m-6">
      <DataRow label="Nome" action={editAction('name', saveProfileName, savingProfile)}>
        <input
          type="text"
          value={profileName}
          onChange={(e) => setProfileName(e.target.value)}
          readOnly={!isEditing('name')}
          className={`placeholder:uppercase ${inputClass} uppercase ${inputStateClass(isEditing('name'))}`}
          placeholder="Nome completo"
        />
      </DataRow>

      {userId && <UsernameField key={userId} userId={userId} />}

      <DataRow label="E-mail" action={editAction('email', saveEmail, savingAccountField)}>
        <input
          type={isEmailVisible ? 'email' : 'text'}
          value={isEmailVisible ? newEmail : maskedPrivateValue}
          onChange={(e) => setNewEmail(e.target.value)}
          readOnly={!isEditing('email')}
          className={`placeholder:uppercase ${inputClass} uppercase ${inputStateClass(isEditing('email'))}`}
          placeholder="E-mail de acesso"
        />
      </DataRow>

      <div className="px-4 py-3 sm:px-6">
        <div className="mb-3 flex items-center justify-between gap-3">
          <span className="uppercase text-[14px] leading-5 text-gray-500">Senha</span>
          {editAction('password', savePassword, savingAccountField)}
        </div>

        <div className="grid grid-cols-2 gap-2">
          <input
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            readOnly={!isEditing('password')}
            className={`placeholder:uppercase ${pillInputClass} ${inputStateClass(isEditing('password'))}`}
            placeholder="Nova senha"
          />
          <input
            type="password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            readOnly={!isEditing('password')}
            className={`placeholder:uppercase ${pillInputClass} ${inputStateClass(isEditing('password'))}`}
            placeholder="Confirmar"
          />
        </div>
      </div>
    </div>
  );
}
