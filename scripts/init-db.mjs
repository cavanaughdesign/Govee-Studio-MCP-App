(async () => {
  try {
    const mod = await import('../dist/db/index.js');
    if (!mod.getDatabase) {
      console.error('getDatabase not found on module');
      process.exit(2);
    }
    const db = mod.getDatabase();
    console.log('Initialized DB at:', db.name);
    if (mod.closeDatabase) mod.closeDatabase();
    process.exit(0);
  } catch (e) {
    console.error('Failed to init DB:', e);
    process.exit(1);
  }
})();
