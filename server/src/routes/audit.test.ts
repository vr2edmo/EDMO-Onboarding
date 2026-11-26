import { describe, expect, it, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';
import { login, makeInstitution, makeUser } from '../test/helpers.js';

const app = createApp();

let alphaId: string;
let betaId: string;
let alphaCookie: string;
let betaCookie: string;

describe('institution audit log', () => {
  beforeEach(async () => {
    const alpha = await makeInstitution('Alpha University');
    const beta = await makeInstitution('Beta College');
    alphaId = alpha._id.toString();
    betaId = beta._id.toString();
    await makeUser('alpha@example.edu', 'client_admin', alpha._id);
    await makeUser('beta@example.edu', 'client_admin', beta._id);
    alphaCookie = await login(app, 'alpha@example.edu');
    betaCookie = await login(app, 'beta@example.edu');
  });

  it('shows an institution its own entries, newest first, with filters and paging', async () => {
    await request(app)
      .patch(`/api/institutions/${alphaId}`)
      .set('Cookie', alphaCookie)
      .send({ state: 'CA' });
    await request(app)
      .patch(`/api/institutions/${betaId}`)
      .set('Cookie', betaCookie)
      .send({ state: 'NY' });

    const res = await request(app)
      .get(`/api/institutions/${alphaId}/audit`)
      .set('Cookie', alphaCookie);
    expect(res.status).toBe(200);
    expect(res.body.entries.map((e: { action: string }) => e.action)).toEqual([
      'institution_update',
      'login',
    ]);
    expect(
      res.body.entries.every((e: { institutionId: string }) => e.institutionId === alphaId),
    ).toBe(true);
    expect(res.body.nextBefore).toBeNull();

    const filtered = await request(app)
      .get(`/api/institutions/${alphaId}/audit?action=login`)
      .set('Cookie', alphaCookie);
    expect(filtered.body.entries).toHaveLength(1);
    expect(filtered.body.entries[0].target).toMatchObject({ type: 'session' });

    const page = await request(app)
      .get(`/api/institutions/${alphaId}/audit?limit=1`)
      .set('Cookie', alphaCookie);
    expect(page.body.entries).toHaveLength(1);
    expect(page.body.nextBefore).toBeTruthy();
    const next = await request(app)
      .get(
        `/api/institutions/${alphaId}/audit?limit=1&before=${encodeURIComponent(page.body.nextBefore)}`,
      )
      .set('Cookie', alphaCookie);
    expect(next.body.entries[0].action).toBe('login');
  });

  it('never shows another institution its entries', async () => {
    const res = await request(app)
      .get(`/api/institutions/${alphaId}/audit`)
      .set('Cookie', betaCookie);
    expect(res.status).toBe(403);
  });

  it('rejects a bad query', async () => {
    const res = await request(app)
      .get(`/api/institutions/${alphaId}/audit?action=teleport`)
      .set('Cookie', alphaCookie);
    expect(res.status).toBe(400);
  });
});
