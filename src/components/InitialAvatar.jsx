export default function InitialAvatar({ name, className = '' }) {
  const [initial = '?'] = name.trim().normalize();

  return (
    <span
      aria-hidden="true"
      className={`flex shrink-0 items-center justify-center rounded-full border border-gray-700 bg-black font-normal text-white ${className}`}
    >
      {initial.toUpperCase()}
    </span>
  );
}
