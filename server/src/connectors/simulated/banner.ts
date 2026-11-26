import { field } from '../types.js';
import { ruleSystemConnector } from './ruleSystem.js';

/** Ellucian Banner: two-way articulation rule sync by API or SFTP file exchange. Simulated. */
export const bannerConnector = ruleSystemConnector({
  id: 'banner',
  name: 'Ellucian Banner',
  vendor: 'Ellucian',
  description:
    "Keep Banner's transfer articulation rules and EDMO's in step, both ways, through the Ethos API with credentials the institution provisions, or by SFTP file exchange.",
  patterns: ['api', 'sftp_file'],
  systemName: 'Banner',
  settingsFields: [
    field({
      key: 'ethosBaseUrl',
      label: 'Ethos API base URL',
      type: 'text',
      required: true,
      patterns: ['api'],
      placeholder: 'https://integrate.elluciancloud.com',
    }),
    field({
      key: 'apiKey',
      label: 'Ethos API key',
      type: 'secret',
      required: true,
      patterns: ['api'],
    }),
    field({
      key: 'host',
      label: 'SFTP host',
      type: 'text',
      required: true,
      patterns: ['sftp_file'],
    }),
    field({
      key: 'username',
      label: 'SFTP username',
      type: 'text',
      required: true,
      patterns: ['sftp_file'],
    }),
    field({
      key: 'password',
      label: 'SFTP password',
      type: 'secret',
      required: true,
      patterns: ['sftp_file'],
    }),
    field({
      key: 'institutionCode',
      label: 'Banner institution code',
      type: 'text',
      required: true,
      placeholder: 'e.g. 003594',
    }),
  ],
});
