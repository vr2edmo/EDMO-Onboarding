import type { PublicUser, ViewAsSession } from '@tce/shared';
import type { ProductDoc } from '../models/Product.js';

declare global {
  namespace Express {
    interface Request {
      /**
       * Set by attachUser when a valid session cookie is present. During a view-as session
       * this is the client's view (a Client Admin of the institution), not the staff account.
       */
      user?: PublicUser;
      /** The signed-in account itself, which differs from `user` only during view-as. */
      realUser?: PublicUser;
      /** Set during a view-as session. Every write is refused while it is set. */
      viewAs?: ViewAsSession;
      /** Set by requireApiKey on the /api/v1 product APIs. */
      product?: ProductDoc;
    }
  }
}

export {};
