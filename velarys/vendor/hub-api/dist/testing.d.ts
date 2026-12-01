import { type ReplyKey, type ReplyStatement, type SignedReply } from './reply-signature.js';
import { type SignedTechnicianList, type TechnicianListStatement } from './technicians.js';
/**
 * Authentificateur WebAuthn logiciel, pour les tests : produit exactement ce que renvoie
 * `navigator.credentials.get()` (authenticatorData, clientDataJSON, signature DER ES256).
 */
export declare class FakeAuthenticator {
    readonly rpId: string;
    readonly origin: string;
    readonly credentialId: string;
    private readonly keys;
    private counter;
    constructor(rpId?: string, origin?: string);
    get replyKey(): ReplyKey;
    /** La même passkey, déclarée passkey de gérant (elle peut signer une liste d'intervenants). */
    get managerKey(): ReplyKey;
    /** Signe une liste d'intervenants comme le ferait l'admin. */
    signTechnicians(statement: TechnicianListStatement): SignedTechnicianList;
    sign(statement: ReplyStatement, opts?: {
        flags?: number;
        origin?: string;
        type?: string;
        challenge?: string;
        rpId?: string;
    }): SignedReply;
    private assert;
}
