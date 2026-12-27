/** What the letters of DISCO stand for. */
export function Acronym({ className = '' }: { className?: string }) {
  return (
    <span className={className}>
      {'Deprojection Image Software for Circumstellar Objects'.split(' ').map((word, i) => (
        <span key={word}>
          {i > 0 && ' '}
          {word === 'for' ? word : <><b className="font-bold text-fd-primary">{word[0]}</b>{word.slice(1)}</>}
        </span>
      ))}
    </span>
  );
}
