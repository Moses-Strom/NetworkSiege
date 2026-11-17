import { MatchManager } from './matchManager';

describe('Backend Server', () => {
  it('should import match manager without errors', () => {
    // This test ensures the module can be imported properly
    expect(MatchManager).toBeDefined();
  });
});