import { describe, expect, it } from 'vitest';

import { reposOutsideProse } from '../src/lib/repos';

describe('reposOutsideProse', () => {
  it('drops a repository the prose already links to', () => {
    expect(reposOutsideProse('[`tool`](https://github.com/Owner/tool) does it.', ['Owner/tool', 'Owner/other'])).toEqual(['Owner/other']);
  });

  it('compares case-insensitively and ignores a .git suffix and a longer repository with the same prefix', () => {
    expect(reposOutsideProse('<https://github.com/owner/TOOL.git> and https://github.com/Owner/tool-extra', ['Owner/tool', 'Owner/tool-extra2'])).toEqual(['Owner/tool-extra2']);
  });

  it('keeps every repository when the body links none', () => {
    expect(reposOutsideProse('No links.', ['A/b', 'C/d'])).toEqual(['A/b', 'C/d']);
  });

  it('counts bibliography-resolved URLs passed via extraUrls', () => {
    expect(reposOutsideProse('See.[^tool]', ['Owner/tool', 'Owner/other'], ['https://github.com/owner/tool'])).toEqual(['Owner/other']);
  });
});
