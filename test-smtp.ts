async function test() {
    const [{ default: fs }, { default: nodemailer }] = await Promise.all([import('node:fs'), import('nodemailer')]);
    const envFile = fs.readFileSync('.env', 'utf8');
    const env: Record<string, string | undefined> = {};
    envFile.split('\n').forEach(line => {
        const [key, ...values] = line.split('=');
        if (key && values.length > 0) {
            let val = values.join('=').trim();
            if (val.startsWith('"') && val.endsWith('"')) {
                val = val.substring(1, val.length - 1);
            }
            env[key.trim()] = val;
        }
    });

    try {
        const smtpTransporter = nodemailer.createTransport({
            host: env.SMTP_HOST,
            port: parseInt(env.SMTP_PORT || '465', 10),
            secure: parseInt(env.SMTP_PORT || '465', 10) === 465,
            auth: {
                user: env.SMTP_USER,
                pass: env.SMTP_PASS,
            },
        });
        
        console.log('SMTP configuration loaded; credentials omitted.');
        
        await smtpTransporter.verify();
        console.log("Success!");
    } catch {
        console.error('SMTP verification failed; check server configuration.');
    }
}

test().catch(() => {
    console.error('SMTP verification could not start; check configuration.');
    process.exitCode = 1;
});
