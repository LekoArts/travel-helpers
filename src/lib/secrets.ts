import { Buffer } from 'node:buffer'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

const PREFIX = 'travel:secret:v1:'

export interface Secrets {
	/** Encrypt a value for the database. */
	seal: (value: unknown) => string
	/** Decrypt what `seal` made. Throws when the key is missing or not the one it was sealed with. */
	open: <T>(sealed: string) => T
	isSealed: (kept: string) => boolean
}

/**
 * Encrypts what must not sit readable in the database, with AES-256-GCM.
 * The key is 32 random bytes in base64 (`openssl rand -base64 32`). There is
 * one key: after changing it, what was sealed before cannot be opened.
 */
export function createSecrets(base64Key: string | undefined): Secrets {
	const key = base64Key
		? Buffer.from(base64Key, 'base64')
		: undefined
	if (key && (key.byteLength !== 32 || key.toString('base64') !== base64Key))
		throw new Error('SUBSCRIPTION_SECRET_KEY must be 32 bytes in base64. Make one with: openssl rand -base64 32')
	const need = () => {
		if (!key)
			throw new Error('SUBSCRIPTION_SECRET_KEY is not set, so a sign-in cannot be kept. Make one with: openssl rand -base64 32')
		return key
	}
	return {
		seal(value) {
			const iv = randomBytes(12)
			const cipher = createCipheriv('aes-256-gcm', need(), iv, { authTagLength: 16 })
			const text = Buffer.concat([
				cipher.update(JSON.stringify(value), 'utf8'),
				cipher.final(),
			])
			return PREFIX + [
				iv,
				text,
				cipher.getAuthTag(),
			].map(part => part.toString('base64url')).join('.')
		},
		open(sealed) {
			const parts = sealed.slice(PREFIX.length).split('.').map(part => Buffer.from(part, 'base64url'))
			const [iv, text, tag] = parts
			if (!sealed.startsWith(PREFIX) || parts.length !== 3 || iv.byteLength !== 12 || tag.byteLength !== 16)
				throw new Error('not something this app sealed')
			const decipher = createDecipheriv('aes-256-gcm', need(), iv, { authTagLength: 16 })
			decipher.setAuthTag(tag)
			return JSON.parse(Buffer.concat([
				decipher.update(text),
				decipher.final(),
			]).toString('utf8'))
		},
		isSealed: kept => kept.startsWith(PREFIX),
	}
}
