import nodemailer from 'nodemailer';

const requireMailEnv = () => {
  const user = process.env.EMAIL_USER;
  const pass = process.env.EMAIL_PASSWORD;
  if (!user || !pass) {
    throw new Error('EMAIL_USER and EMAIL_PASSWORD are required');
  }
  return { user, pass };
};

let cachedTransporter: nodemailer.Transporter | null = null;
let cachedTransporterUser: string | null = null;

const transporter = () => {
  const { user, pass } = requireMailEnv();
  if (cachedTransporter && cachedTransporterUser === user) return { transporter: cachedTransporter, user };
  cachedTransporter = nodemailer.createTransport({
    service: 'gmail',
    pool: true,
    maxConnections: 2,
    auth: { user, pass },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 20000
  });
  cachedTransporterUser = user;
  return { transporter: cachedTransporter, user };
};

export async function sendLoginOtpEmail(to: string, otp: string): Promise<void> {
  const { transporter: mailer, user } = transporter();
  await mailer.sendMail({
    from: `"ChairBord Solar" <${user}>`,
    to,
    subject: 'Your ChairBord login OTP',
    text: `Your ChairBord login OTP is ${otp}. It expires in 10 minutes. Do not share this OTP with anyone.`,
    html: `<p>Your ChairBord login OTP is <strong>${otp}</strong>.</p><p>It expires in 10 minutes. Do not share this OTP with anyone.</p>`
  });
}
