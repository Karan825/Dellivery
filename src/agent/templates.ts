import type { Language, ReasonCode } from "@/src/domain/types";

const TAMIL_CITIES = new Set(["chennai", "coimbatore", "madurai", "trichy", "salem"]);
const HINDI_CITIES = new Set(["lucknow", "patna", "jaipur", "kanpur", "varanasi", "bhopal", "indore"]);

/** Picks a sensible Turn-0 language when preferred_language is null (30.7% of NDRs). */
export function pickInitialLanguage(
    preferred: Language | null | undefined,
    city: string
): Language {
    if (preferred) return preferred;
    const normalized = city.trim().toLowerCase();
    if (TAMIL_CITIES.has(normalized)) return "ta";
    if (HINDI_CITIES.has(normalized)) return "hi";
    return "en";
}

const OPENERS: Record<Language, Record<ReasonCode, (brand: string) => string>> = {
    en: {
        CUSTOMER_NOT_REACHABLE: (b) =>
            `Hi! Delivery of your ${b} COD order failed because we couldn't reach you. Which day (today to +3 days, no Sundays) and slot (morning/afternoon/evening) works for a re-attempt?`,
        ADDRESS_ISSUE: (b) =>
            `Hi! We couldn't deliver your ${b} order due to an address issue. Please share your complete house/flat number, a nearby landmark, and your 6-digit pincode.`,
        FUTURE_DELIVERY_REQUESTED: (b) =>
            `Hi! You requested a later delivery for your ${b} order. Which day (today to +3 days, no Sundays) and slot (morning/afternoon/evening) works best?`,
        COD_NOT_READY: (b) =>
            `Hi! Delivery of your ${b} COD order failed because cash wasn't ready. Would you like a prepaid payment link, or a new delivery slot (morning/afternoon/evening)?`,
        CUSTOMER_REFUSED: (b) =>
            `Hi! Your ${b} order was marked refused on our last attempt. Would you like to schedule a re-attempt or confirm cancellation/return (RTO)?`,
    },
    hinglish: {
        CUSTOMER_NOT_REACHABLE: (b) =>
            `Namaste! Aapka ${b} COD order deliver nahi ho paaya kyunki contact nahi ho saka. Kaunsa din (aaj se +3 din tak, Sunday chhodkar) aur slot (subah/dopahar/shaam) theek rahega?`,
        ADDRESS_ISSUE: (b) =>
            `Namaste! Address issue ki wajah se aapka ${b} order deliver nahi ho paaya. Please apna house/flat no., paas ka landmark, aur 6-digit pincode bhej dijiye.`,
        FUTURE_DELIVERY_REQUESTED: (b) =>
            `Namaste! Aapne ${b} order baad mein deliver karne ko kaha tha. Kaunsa din (aaj se +3 din tak, Sunday chhodkar) aur slot (subah/dopahar/shaam) sahi rahega?`,
        COD_NOT_READY: (b) =>
            `Namaste! Cash ready na hone se aapka ${b} COD order deliver nahi ho paaya. Kya hum prepaid payment link bhejein, ya naya delivery slot book karein?`,
        CUSTOMER_REFUSED: (b) =>
            `Namaste! Aapka ${b} order pichhli koshish mein refused mark hua tha. Kya aap re-attempt chahte hain ya return/cancel (RTO) confirm karein?`,
    },
    hi: {
        CUSTOMER_NOT_REACHABLE: (b) =>
            `नमस्ते! आपसे संपर्क न हो पाने के कारण आपका ${b} COD ऑर्डर डिलीवर नहीं हो सका। कृपया बताएं कि आज से 3 दिनों के भीतर (रविवार को छोड़कर) किस दिन और किस समय (सुबह/दोपहर/शाम) दोबारा डिलीवरी करें?`,
        ADDRESS_ISSUE: (b) =>
            `नमस्ते! पते में समस्या के कारण आपका ${b} ऑर्डर डिलीवर नहीं हो सका। कृपया पूरा मकान/फ्लैट नंबर, नज़दीकी लैंडमार्क और 6 अंकों का पिनकोड भेजें।`,
        FUTURE_DELIVERY_REQUESTED: (b) =>
            `नमस्ते! आपने अपने ${b} ऑर्डर की डिलीवरी बाद में कराने का अनुरोध किया था। कृपया बताएं किस दिन (आज से 3 दिनों में, रविवार छोड़कर) और किस स्लॉट (सुबह/दोपहर/शाम) में डिलीवरी करें?`,
        COD_NOT_READY: (b) =>
            `नमस्ते! नकद उपलब्ध न होने के कारण आपका ${b} COD ऑर्डर डिलीवर नहीं हो सका। क्या आप ऑनलाइन भुगतान (प्रीपेड लिंक) करना चाहेंगे या नया डिलीवरी स्लॉट बुक करें?`,
        CUSTOMER_REFUSED: (b) =>
            `नमस्ते! आपका ${b} ऑर्डर पिछली बार अस्वीकार (refused) दर्ज हुआ था। क्या आप दोबारा डिलीवरी चाहते हैं या वापसी/रद्द (RTO) की पुष्टि करें?`,
    },
    ta: {
        CUSTOMER_NOT_REACHABLE: (b) =>
            `வணக்கம்! உங்களைத் தொடர்பு கொள்ள முடியாததால் உங்கள் ${b} COD ஆர்டர் டெலிவரி ஆகவில்லை. இன்று முதல் 3 நாட்களுக்குள் (ஞாயிறு தவிர) எந்த நாள் மற்றும் நேரம் (காலை/மதியம்/மாலை) சரி?`,
        ADDRESS_ISSUE: (b) =>
            `வணக்கம்! முகவரி சிக்கலால் உங்கள் ${b} ஆர்டர் டெலிவரி ஆகவில்லை. முழு வீடு/பிளாட் எண், அருகிலுள்ள அடையாளம் (landmark) மற்றும் 6 இலக்க பின்கோடை அனுப்பவும்.`,
        FUTURE_DELIVERY_REQUESTED: (b) =>
            `வணக்கம்! உங்கள் ${b} ஆர்டரைப் பிறகு டெலிவரி செய்யக் கேட்டிருந்தீர்கள். எந்த நாள் (இன்று முதல் 3 நாட்களுக்குள், ஞாயிறு தவிர) மற்றும் நேரம் (காலை/மதியம்/மாலை) வசதியாக இருக்கும்?`,
        COD_NOT_READY: (b) =>
            `வணக்கம்! பணம் தயாராக இல்லாததால் உங்கள் ${b} COD ஆர்டர் டெலிவரி ஆகவில்லை. ஆன்லைன் (prepaid) இணைப்பை அனுப்பலாமா அல்லது புதிய டெலிவரி நேரத்தைத் தேர்வு செய்யலாமா?`,
        CUSTOMER_REFUSED: (b) =>
            `வணக்கம்! கடந்த முயற்சியில் உங்கள் ${b} ஆர்டர் மறுக்கப்பட்டது எனப் பதிவாகியுள்ளது. மீண்டும் டெலிவரி செய்யலாமா அல்லது ரத்து/திரும்ப அனுப்ப (RTO) உறுதிப்படுத்தலாமா?`,
    },
};

export function getOpenerMessage(lang: Language, reason: ReasonCode, brand: string): string {
    return OPENERS[lang][reason](brand);
}

export const SAFE_TEMPLATES = {
    reminder: {
        en: "Quick reminder: please reply with how you'd like to proceed with your delivery so we can help before it is returned. Reply STOP to opt out.",
        hinglish: "Chhota reminder: please batayein aap apne order ki delivery kaise karwana chahte hain, warna return ho sakta hai. Messages band karne ke liye STOP likhein.",
        hi: "रिमाइंडर: कृपया बताएं आप अपने ऑर्डर की डिलीवरी कैसे चाहते हैं, ताकि यह वापस न जाए। मैसेज बंद करने के लिए STOP लिखें।",
        ta: "நினைவூட்டல்: ஆர்டர் திரும்பிச் செல்வதற்கு முன் உங்கள் டெலிவரி விருப்பத்தைப் பதிலளிக்கவும். மெசேஜ்களை நிறுத்த STOP என அனுப்பவும்.",
    },
    optOutConfirmed: {
        en: "Understood. You have been opted out and will not receive any further messages from us.",
        hinglish: "Samajh gaye. Aapko opt-out kar diya gaya hai aur ab aage koi message nahi bheja jayega.",
        hi: "समझ गए। आपको ऑप्ट-आउट कर दिया गया है और अब कोई संदेश नहीं भेजा जाएगा।",
        ta: "புரிந்தது. நீங்கள் மெசேஜ் பட்டியலிலிருந்து நீக்கப்பட்டுவிட்டீர்கள்; இனி செய்திகள் வராது.",
    },
    closePolitely: {
        en: "I'm sorry for the inconvenience. I'll close this chat here—if you need help with your order, our support team is happy to assist at support@dellivery.example.",
        hinglish: "Asamaanjasya/pareshani ke liye maaf kijiye. Main yeh chat yahin band kar raha hoon—agar order mein help chahiye to hamari ops team support@dellivery.example par madad karegi.",
        hi: "असुविधा के लिए क्षमा करें। हम इस चैट को यहीं समाप्त कर रहे हैं—किसी भी सहायता के लिए हमारी सहायता टीम support@dellivery.example पर उपलब्ध है।",
        ta: "சிரமத்திற்கு மன்னிக்கவும். இந்த உரையாடலை இத்துடன் முடிக்கிறோம்—உதவி தேவைப்பட்டால் support@dellivery.example என்ற மின்னஞ்சலில் எங்கள் குழுவைத் தொடர்பு கொள்ளலாம்.",
    },
    noPromiseFallback: {
        en: "I'm sorry, I cannot offer any discount, refund, or free delivery. Would you like to schedule a re-attempt or confirm a return (RTO)?",
        hinglish: "Maaf kijiye, main koi discount, refund ya free delivery offer nahi kar sakta. Kya aap re-attempt schedule karna chahenge ya return (RTO) confirm karein?",
        hi: "क्षमा करें, मैं कोई छूट, रिफंड या मुफ़्त डिलीवरी नहीं दे सकता। क्या आप दोबारा डिलीवरी चाहते हैं या वापसी (RTO) की पुष्टि करें?",
        ta: "மன்னிக்கவும், என்னால் தள்ளுபடி, பணம் திரும்பத் தருதல் அல்லது இலவச டெலிவரி வழங்க முடியாது. மீண்டும் டெலிவரி செய்யலாமா அல்லது திரும்ப அனுப்ப (RTO) உறுதிப்படுத்தலாமா?",
    },
    escalatedToOps: {
        en: "I've handed your request to our operations team so they can help you directly.",
        hinglish: "Maine aapka case hamari ops team ko de diya hai, woh aapse seedha madad karenge.",
        hi: "मैंने आपका अनुरोध हमारी ऑप्स टीम को भेज दिया है, वे शीघ्र सहायता करेंगे।",
        ta: "உங்கள் கோரிக்கையை எங்கள் செயல்பாட்டுக் குழுவிடம் ஒப்படைத்துள்ளேன்; அவர்கள் நேரடியாக உதவுவார்கள்.",
    },
} as const satisfies Record<string, Record<Language, string>>;