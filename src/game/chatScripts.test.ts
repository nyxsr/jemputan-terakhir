import { describe, expect, it } from 'vitest';
import { NIGHTS } from '../constants';
import type { OrderDef } from '../types';
import { makeChatScript, type ChatScene } from './chatScripts';

const templates = ['bunga', 'mama', 'pekerja', 'mahasiswa', ...NIGHTS[5].pool];
const DEST = 'Jalan Tujuan Rahasia';

function makeOrder(tpl: string, slot = 0): OrderDef {
  const arch = NIGHTS[5].pool.find((id) => id === tpl) ?? null;
  return {
    id: `n8-${slot}`,
    kind: arch ? 'anom' : 'normal',
    arch, tpl,
    customer: 'Nama Penumpang',
    fare: 39000,
    pickupLabel: 'Nama Penumpang • Jalan Braga',
    destLabel: DEST,
    pickup: { x: 72 + slot, z: 51 },
    dest: { x: 934, z: 73 - slot },
    routeLenM: 1000,
    etaSec: 160,
    tell: null,
    noise: tpl === 'bunga',
  };
}

function walk(scene: ChatScene): ChatScene[] {
  return [scene, ...scene.choices.flatMap((choice) => walk(choice.response))];
}

describe('passenger chat', () => {
  it.each(templates)('%s has stable alternate takes without leaking the destination in pickup chat', (tpl) => {
    const opening = new Set<string>();
    for (let slot = 0; slot < 12; slot++) {
      const order = makeOrder(tpl, slot);
      const script = makeChatScript(order);
      opening.add(JSON.stringify(script.pickup.steps));
      expect(makeChatScript(order)).toEqual(script);
      expect(JSON.stringify(script.pickup)).not.toContain(DEST);
      expect(script.pickup.choices.length).toBeGreaterThan(1);
      expect(script.ride.choices.length).toBeGreaterThan(0);
      expect(walk(script.pickup).every((part) => part.steps.length > 0)).toBe(true);
    }
    expect(opening.size).toBeGreaterThan(1);
  });

  it('allows a single follow-up on some normal and some anomalous orders', () => {
    const followUps = (style: string) => makeChatScript(makeOrder(style)).pickup.choices
      .flatMap((choice) => choice.response.choices);
    expect(followUps('bunga').length).toBeGreaterThan(0);
    expect(followUps('creepydest').length).toBeGreaterThan(0);
    for (const template of templates) {
      expect(followUps(template).every((choice) => choice.response.choices.length === 0)).toBe(true);
    }
  });

  it('keeps the dead-chat clue and the final reveal in automatic messages', () => {
    const deadchat = makeChatScript(makeOrder('deadchat'));
    expect(deadchat.ride.steps).toContainEqual({ type: 'sys', text: 'Nomor penumpang tidak aktif.' });
    const finale = makeChatScript({ ...makeOrder('deadchat'), final: true });
    expect(JSON.stringify(finale.pickup)).not.toContain('lima malam');
    expect(JSON.stringify(finale.ride.steps)).toContain('lima malam');
  });
});
