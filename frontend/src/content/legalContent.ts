// Structured content for JP's Best in Town's static legal/info pages.
//
// IMPORTANT — read before publishing:
// This is a solid, industry-standard starting draft reflecting what
// JP's Best in Town actually does (Razorpay for payments, Supabase for data storage,
// Brevo for email, 2Factor for SMS once live) — not generic filler. But
// it is NOT a substitute for review by a qualified lawyer/CA, especially
// given India's DPDP Act 2023 obligations around consent and grievance
// handling. Every [PLACEHOLDER: ...] below is a fact only you can
// supply — I have not invented a business address, GST number, or a
// real person's name, since fabricating those on a legal document would
// be actively misleading rather than just incomplete.

export const termsContent = {
  title: "Terms & Conditions",
  lastUpdated: "30 August 2026",
  intro:
    "These Terms & Conditions govern your use of JP's Best in Town and any purchase you make through it. By creating an account or placing an order, you agree to these terms.",
  sections: [
    {
      heading: "Eligibility",
      content:
        "You must be at least 18 years old and capable of entering a binding contract under Indian law to create an account or place an order on JP's Best in Town.",
    },
    {
      heading: "Account & Security",
      content: [
        "You're responsible for keeping your password confidential and for all activity under your account.",
        "New devices require a one-time verification code sent to your registered email before sign-in completes — this protects your account even if your password is ever compromised.",
        "Notify us immediately if you suspect unauthorized access to your account.",
      ],
    },
    {
      heading: "Products, Pricing & Availability",
      content: [
        "Prices are listed in INR and include applicable taxes unless stated otherwise.",
        "We make reasonable efforts to ensure pricing and product information is accurate, but errors can occur — if a product is mispriced due to a technical or clerical error, we reserve the right to cancel the order and issue a full refund.",
        "Product availability is not guaranteed until payment is confirmed. Adding an item to your bag reserves it temporarily during checkout, not indefinitely.",
      ],
    },
    {
      heading: "Orders & Order Acceptance",
      content:
        "Your order is a formal offer to purchase. We reserve the right to accept or decline any order — for example if an item is unexpectedly out of stock, pricing was in error, or we suspect fraudulent activity. If we decline an order after payment, a full refund will be issued to your original payment method.",
    },
    {
      heading: "Payments",
      content: [
        "Payments are processed securely through Razorpay. JP's Best in Town does not store your card, UPI, or net-banking credentials — Razorpay handles this in compliance with PCI-DSS standards.",
      ],
    },
    {
      heading: "Shipping & Delivery",
      content:
        "See our Shipping Policy for dispatch timelines, delivery estimates, and serviceable areas.",
    },
    {
      heading: "Cancellations, Returns & Refunds",
      content:
        "Cancellation availability depends on whether an item has entered preparation or has been handed to delivery. Contact support for help. The final cancellation and refund rules must be published before launch.",
    },
    {
      heading: "Third-Party Sellers",
      content:
        "Some products are supplied and prepared by local partner sellers. JP's Best in Town coordinates customer checkout and delivery. Sellers are responsible for accurate product information, safe preparation and making each order ready for pickup.",
    },
    {
      heading: "Intellectual Property",
      content:
        "The JP's Best in Town name, logo, and all website content (excluding third-party seller product listings) are the property of JP's Best in Town and may not be reproduced without written permission.",
    },
    {
      heading: "Limitation of Liability",
      content:
        "JP's Best in Town is not liable for indirect, incidental, or consequential damages arising from your use of the platform, to the fullest extent permitted by Indian law. Nothing in these terms limits liability that cannot be excluded under the Consumer Protection Act, 2019.",
    },
    {
      heading: "Governing Law & Jurisdiction",
      content:
        "These terms are governed by the laws of India. Any disputes will be subject to the exclusive jurisdiction of the courts of [PLACEHOLDER: your city, e.g. Coimbatore, Tamil Nadu].",
    },
    {
      heading: "Grievance Officer",
      content:
        "In accordance with the Consumer Protection (E-Commerce) Rules, 2020 and the Information Technology Act, 2000, the details of our Grievance Officer are: Name: [PLACEHOLDER]. Email: [PLACEHOLDER]. We aim to acknowledge complaints within 48 hours and resolve them within 30 days.",
    },
    {
      heading: "Changes to These Terms",
      content:
        "We may update these terms from time to time. Continued use of JP's Best in Town after changes are posted constitutes acceptance of the updated terms.",
    },
    {
      heading: "Contact Us",
      content: "For questions about these terms, reach us at [PLACEHOLDER: support email].",
    },
  ],
};

export const privacyContent = {
  title: "Privacy Policy",
  lastUpdated: "2 September 2026",
  intro:
    "This Privacy Policy explains how JP's Best in Town (\"JP's Best in Town\", \"we\", \"us\", or \"our\") collects, uses, stores, shares and protects personal information when you access or use the JP's Best in Town website, mobile application, marketplace, products and related services (collectively, the \"Platform\"). JP's Best in Town operates an online marketplace that enables independent sellers (\"Sellers\") to offer products to customers (\"Customers\"). By using the Platform, you acknowledge that you have read and understood this Privacy Policy.",
  sections: [
    {
      heading: "About JP's Best in Town",
      content: [
        "Legal Entity / Business Name: [PLACEHOLDER: legal business / proprietor name]",
        "Brand: JP's Best in Town",
        "Website: https://jpsbestintowngreens.vercel.app",
        "Registered Address: [PLACEHOLDER: registered business address]",
        "Email: [PLACEHOLDER: customer support email]",
        "Grievance Email: [PLACEHOLDER: customer support email]",
        "For privacy-related questions or requests, you may contact us using the details above.",
      ],
    },
    {
      heading: "Personal Data We Collect",
      content: [
        "Account Information: name, mobile number, email address, login/authentication information, account preferences.",
        "Order and Delivery Information: billing address, shipping/delivery address, order details, products purchased, order history, delivery and tracking information, communications relating to orders.",
        "Payment Information: payments may be processed through third-party payment service providers such as Razorpay. JP's Best in Town may receive transaction-related information such as transaction ID, payment status, payment method, amount paid, and refund status. JP's Best in Town does not intend to store complete card numbers, CVV numbers or other payment credentials on its own servers where such information is processed directly by the payment service provider. Third-party payment providers may process information under their own privacy policies and applicable laws.",
        "Seller Information: if you register as a Seller, we may collect your name/business name, mobile number, email address, business address, PAN/GST details where applicable, bank/account settlement information, product and inventory information, seller verification information, and documents required for onboarding and compliance.",
        "Technical Information: when you access JP's Best in Town, we may automatically collect your IP address, browser type, device information, operating system, pages visited, approximate location derived from technical information, date and time of access, referring pages, cookies and similar technologies, and error/diagnostic information.",
        "Communications: we may retain communications between you and JP's Best in Town, including customer support conversations, emails, messages concerning orders, complaints and grievances, and seller support communications.",
      ],
    },
    {
      heading: "How We Use Personal Data",
      content: [
        "Creating and managing user accounts.",
        "Processing and fulfilling orders.",
        "Facilitating payments and refunds.",
        "Connecting Customers with Sellers.",
        "Providing delivery and logistics services.",
        "Providing customer and seller support.",
        "Verifying Seller information.",
        "Preventing fraud, abuse and unauthorized transactions.",
        "Maintaining Platform security.",
        "Improving our website, products and services.",
        "Understanding Platform usage and performance.",
        "Sending transactional communications.",
        "Sending promotional communications where legally permitted and, where required, with your consent.",
        "Complying with applicable laws, regulations, court orders and government requests.",
        "Resolving disputes and enforcing our agreements.",
        "Maintaining business, tax, accounting and transaction records.",
        "Protecting the rights, property and safety of JP's Best in Town, its users and third parties.",
        "We aim to collect and process personal data that is reasonably necessary for the relevant purpose.",
      ],
    },
    {
      heading: "Legal Basis and Consent",
      content: [
        "Where applicable, JP's Best in Town may process personal data based on: your consent; your request to receive products or services; performance of a contract or steps requested before entering into a contract; compliance with legal obligations; legitimate and lawful business purposes permitted under applicable law; protection against fraud, misuse and security threats; and other lawful grounds available under applicable Indian law.",
        "Where consent is required, JP's Best in Town will seek consent through an appropriate affirmative action. You may withdraw consent where applicable. Withdrawal of consent may affect our ability to provide certain services.",
      ],
    },
    {
      heading: "Cookies",
      content: [
        "JP's Best in Town may use cookies and similar technologies to: keep users logged in; remember preferences; maintain shopping carts; improve website performance; understand website usage; detect security issues; and measure marketing or analytics performance.",
        "You may control cookies through your browser settings. Disabling certain cookies may affect Platform functionality.",
      ],
    },
    {
      heading: "Sharing of Personal Data",
      content: [
        "Sellers — information necessary to fulfil an order may be provided to the relevant Seller.",
        "Payment Providers — payment and transaction information may be processed through payment service providers such as Razorpay.",
        "Logistics Providers — necessary delivery information may be shared with courier and logistics partners.",
        "Technology and Service Providers — we may use third-party providers for hosting, databases, cloud infrastructure, email, SMS/OTP, analytics, security, customer support, and fraud prevention. Such providers may process information on our behalf.",
        "Government and Law Enforcement — we may disclose information where required or permitted by applicable law, court order, governmental direction or lawful request.",
        "Business Transfers — if JP's Best in Town undergoes a merger, acquisition, restructuring, sale of assets or similar transaction, relevant information may be transferred as part of that transaction subject to applicable law.",
        "We do not sell personal data to third parties for their independent commercial use in violation of applicable law.",
      ],
    },
    {
      heading: "Seller and Customer Information",
      content:
        "Because JP's Best in Town is a marketplace, certain information may necessarily be exchanged between Customers and Sellers to facilitate transactions. A Seller receives the order-item and preparation information needed to fulfil the product. Customer delivery addresses and phone numbers are handled by JP's Best in Town and its assigned delivery personnel, and are shared with a Seller only where operationally necessary.",
    },
    {
      heading: "Data Retention",
      content: [
        "We retain personal data only for as long as reasonably necessary for the purposes for which it was collected, including: providing services; maintaining accounts; completing transactions; resolving disputes; preventing fraud; meeting accounting, tax and legal requirements; and enforcing agreements.",
        "When information is no longer required, we may delete, anonymize or securely dispose of it, subject to applicable legal retention requirements.",
      ],
    },
    {
      heading: "Data Security",
      content:
        "JP's Best in Town takes reasonable technical and organizational measures to protect personal data against unauthorized access, alteration, disclosure, loss or misuse. However, no internet transmission or electronic storage system can be guaranteed to be completely secure. Users are responsible for keeping their account credentials and OTPs confidential and must immediately notify JP's Best in Town if they suspect unauthorized access.",
    },
    {
      heading: "Your Rights",
      content: [
        "Subject to applicable law, you may have rights relating to your personal data, including rights to: obtain information about processing; request access to personal data; request correction of inaccurate information; request deletion where legally applicable; withdraw consent where consent is the basis of processing; raise a grievance regarding processing; and exercise other rights available under applicable data-protection law.",
        "Requests may be submitted to [PLACEHOLDER: customer support email]. We may need to verify your identity before processing certain requests.",
      ],
    },
    {
      heading: "Children's Privacy",
      content:
        "JP's Best in Town is intended for users who are legally capable of entering into transactions under applicable law. We do not knowingly request or intentionally collect personal data from children for independent commercial transactions where such collection is prohibited by applicable law. If you believe that a child has provided personal information to JP's Best in Town improperly, please contact us.",
    },
    {
      heading: "Third-Party Links",
      content:
        "The Platform may contain links to third-party websites, applications or services. JP's Best in Town is not responsible for the privacy practices, security or content of third-party services. Users should review the privacy policies of those services separately.",
    },
    {
      heading: "Payment Processing",
      content:
        "JP's Best in Town may use third-party payment processors, including Razorpay, to process payments. Payment processing is subject to the payment provider's terms, security practices and applicable law. JP's Best in Town may receive transaction information necessary to confirm and manage payments but does not intentionally store complete payment credentials such as CVV numbers.",
    },
    {
      heading: "Data Breach and Security Incidents",
      content:
        "Where required by applicable law, JP's Best in Town will take appropriate steps in relation to personal-data breaches, including notification to relevant authorities and/or affected individuals where legally required.",
    },
    {
      heading: "Changes to This Privacy Policy",
      content:
        "We may update this Privacy Policy from time to time. Changes will be published on this page with an updated \"Last Updated\" date. Where required by law, we will provide additional notice or obtain consent.",
    },
    {
      heading: "Grievance Redressal",
      content: [
        "For privacy complaints or concerns, contact:",
        "Grievance Officer: Jackson R",
        "Designation: Grievance Officer",
        "Email: [PLACEHOLDER: customer support email]",
        "Phone: [PLACEHOLDER: business support phone]",
        "Address: [PLACEHOLDER: registered business address]",
        "We will handle grievances in accordance with applicable law.",
      ],
    },
    {
      heading: "Contact Us",
      content: [
        "For questions concerning this Privacy Policy:",
        "JP's Best in Town",
        "Email: [PLACEHOLDER: customer support email]",
        "Phone: [PLACEHOLDER: business support phone]",
        "Address: [PLACEHOLDER: registered business address]",
        "Important: This Privacy Policy should be read together with JP's Best in Town's Terms & Conditions, Seller Policy, Refund/Return Policy and other applicable policies.",
      ],
    },
  ],
};

export const shippingContent = {
  title: "Local Delivery Policy",
  lastUpdated: "Draft — review before launch",
  sections: [
    {
      heading: "Delivery Options",
      content:
        "Customers can request Express delivery (target within 4 hours, subject to availability), choose an available same-day slot, or schedule a future delivery date and slot.",
    },
    {
      heading: "Preorders",
      content:
        "Some homemade and made-to-order products may require advance preparation. Select a future date and slot at checkout. Preparation lead times and order cut-offs must be confirmed for each product before launch.",
    },
    {
      heading: "Delivery Charges",
      content:
        "Any delivery charge will be shown at checkout before payment. The pilot delivery fee and minimum order value are still to be confirmed.",
    },
    {
      heading: "Serviceable Areas",
      content:
        "Delivery is limited to the PIN codes enabled by JP's Best in Town. A PIN code outside the launch allow-list cannot be used to place an order.",
    },
    {
      heading: "Delivery Status",
      content:
        "Order status is available in My Orders. Courier tracking will be shown when a supported delivery partner is connected.",
    },
  ],
};

export const returnsContent = {
  title: "Food Quality, Returns & Refunds",
  lastUpdated: "Draft — review before launch",
  sections: [
    {
      heading: "Food Quality or Incorrect Items",
      content:
        "If an item is damaged, spoiled, missing or different from what you ordered, contact support promptly with your order number and clear photos. Our team will review the issue and confirm the available resolution.",
    },
    {
      heading: "Perishable and Homemade Products",
      content:
        "Change-of-mind returns are not the same as food-quality complaints. The final policy for perishable goods, homemade foods and prepared snacks must be approved before live orders are enabled.",
    },
    {
      heading: "Refunds",
      content:
        "Where a refund is approved, it will be initiated to the original payment method. Processing times depend on the payment provider and will be communicated when the policy is finalized.",
    },
    {
      heading: "Important",
      content:
        "This is a launch draft, not a final legal policy. Do not accept live orders until the operator has approved the food-quality, damaged-item, wrong-item, cancellation and refund rules.",
    },
  ],
};

export const faqsContent = {
  title: "FAQs",
  lastUpdated: "30 August 2026",
  sections: [
    {
      heading: "How do I track my order?",
      content: "Go to My Orders — tracking details appear there once your order ships, and are also emailed to you.",
    },
    {
      heading: "What payment methods are accepted?",
      content:
        "UPI, credit/debit cards, and net banking via Razorpay. We never see or store your card or UPI details directly.",
    },
    {
      heading: "Is my payment information safe?",
      content:
        "Yes — all payments are processed through Razorpay, a PCI-DSS compliant payment gateway. JP's Best in Town's own systems never receive or store your full card or bank details.",
    },
    {
      heading: "How do I return or exchange an item?",
      content: "See our Returns & Exchange page for the full process and eligibility conditions.",
    },
    {
      heading: "Do I need to verify my device every time I sign in?",
      content:
        "No — once you verify a device with the one-time code sent to your email, that device stays trusted for future sign-ins. You'll only see the verification step again on a new device or browser, or if you sign out and clear your browser data.",
    },
    {
      heading: "I forgot my password — what do I do?",
      content: "Use the \"Forgot password?\" link on the sign-in page to receive a password reset email.",
    },
    {
      heading: "How do I become a local seller?",
      content: "Contact our team to discuss supplying products in the initial service areas.",
    },
    {
      heading: "Do you deliver across India?",
      content: "No. We are launching in a small number of local areas first. Enter your PIN code to check serviceability.",
    },
  ],
};

export const contactContent = {
  title: "Contact Us",
  lastUpdated: "2 September 2026",
  sections: [
    {
      heading: "Get in Touch",
      content: [
        "JP's Best in Town ([PLACEHOLDER: legal business / proprietor name])",
        "Email: [PLACEHOLDER: customer support email]",
        "Phone: [PLACEHOLDER: business support phone]",
        "Address: [PLACEHOLDER: registered business address]",
      ],
    },
    {
      heading: "Grievance Officer",
      content: [
        "Name: [PLACEHOLDER: grievance officer]",
        "Designation: Grievance Officer",
        "Email: [PLACEHOLDER: customer support email]",
        "Phone: [PLACEHOLDER: business support phone]",
        "In accordance with the Consumer Protection (E-Commerce) Rules, 2020 and the Information Technology Act, 2000, complaints are acknowledged within 48 hours and resolved within 30 days.",
      ],
    },
    {
      heading: "Order & Support Queries",
      content:
        "For order status, returns, refunds, or account issues, email us with your order ID and we'll get back to you as soon as possible.",
    },
  ],
};

export const aboutContent = {
  title: "About JP's Best in Town",
  lastUpdated: "30 August 2026",
  sections: [
    {
      heading: "Who We Are",
      content:
        "JP's Best in Town brings local families fresh vegetables, fruits, groceries, snacks and homemade favourites.",
    },
    {
      heading: "Our Approach",
      content:
        "We focus on a clean, straightforward shopping experience: transparent pricing, secure checkout, and real customer support — not gimmicks.",
    },
    {
      heading: "Get in Touch",
      content: "Questions, feedback, or partnership inquiries — reach us at [PLACEHOLDER: contact email].",
    },
  ],
};
