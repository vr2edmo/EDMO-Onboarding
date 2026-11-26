import { field } from '../types.js';
import { ruleSystemConnector } from './ruleSystem.js';

/** CollegeSource TES: two-way equivalency rule sync by API or CSV import/export. Simulated. */
export const tesConnector = ruleSystemConnector({
  id: 'tes',
  name: 'CollegeSource TES',
  vendor: 'CollegeSource',
  description:
    "Keep TES equivalency rules and EDMO's in step, both ways, through the TES API or by CSV import and export over SFTP.",
  patterns: ['api', 'sftp_file'],
  systemName: 'TES',
  settingsFields: [
    field({
      key: 'apiBaseUrl',
      label: 'TES API base URL',
      type: 'text',
      required: true,
      patterns: ['api'],
      defaultValue: 'https://tes.collegesource.com/api',
    }),
    field({
      key: 'apiKey',
      label: 'TES API key',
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
    field({ key: 'tesInstitutionId', label: 'TES institution id', type: 'text', required: true }),
  ],
});
