import { describe, expect, it } from 'vitest';
import { authorizeGatewayRequest, validateExternalUser, externalUserFromBody } from '../src/gateway-auth.ts';
describe(
  'external Gateway authentication',
  () => {
    it(
      'accepts only a configured Bearer token and never treats user as the token',
      () => {
        expect(authorizeGatewayRequest({ authorization: 'Bearer gw-secret' }, ['gw-secret']))
          .toEqual(
            { ok: true },
          );
        expect(authorizeGatewayRequest({ authorization: 'Bearer wrong' }, ['gw-secret']))
          .toEqual(
            { ok: false, status: 401 },
          );
        expect(authorizeGatewayRequest({ authorization: 'gw-secret' }, ['gw-secret'])).toEqual(
          { ok: false, status: 401 },
        );
      },
    );
    it('rejects missing or unsafe sealed user subjects', () => {
      expect(validateExternalUser('su_operator')).toBe('su_operator');
      expect(validateExternalUser('')).toBeUndefined();
      expect(validateExternalUser('operator\nadmin')).toBeUndefined();
      expect(externalUserFromBody({ user: 'su_operator' })).toBe('su_operator');
      expect(externalUserFromBody({ user: '' })).toBeUndefined();
    });
  },
);
