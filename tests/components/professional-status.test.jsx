import { expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import ProfessionalsSection from '../../src/pages/dashboard/sections/ProfessionalsSection.jsx';
import { buildShowcaseProfessionalCard } from '../../src/pages/showcase/hooks/useShowcasePresentation.js';
import ShowcaseProfessionalsSection from '../../src/pages/showcase/sections/ShowcaseProfessionalsSection.js';

it.each([
  ['OPEN', 'Aberto', 'bg-green-500'],
  ['BREAK', 'Pausa', 'bg-yellow-400'],
  ['CLOSED', 'Fechado', 'bg-red-500'],
  [undefined, '-', 'bg-gray-500'],
])('usa o status_key %s nas duas telas', (statusKey, label, color) => {
  const professional = {
    id: 'professional',
    name: 'Profissional',
    status: 'active',
    status_key: statusKey,
    availability: [],
  };
  const card = buildShowcaseProfessionalCard(professional, { totalServices: 0 });

  render(
    <>
      <ProfessionalsSection professionals={[professional]} services={[]} />
      <ShowcaseProfessionalsSection cards={[card]} />
    </>,
  );

  const labels = screen.getAllByText(label);
  expect(labels).toHaveLength(2);
  for (const element of labels) {
    expect(element).toHaveClass('uppercase');
    expect(element.previousElementSibling).toHaveClass(color);
  }
});
