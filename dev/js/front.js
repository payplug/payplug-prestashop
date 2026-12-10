/**
 * 2013 - COPYRIGHT_YEAR Payplug SAS
 *
 * NOTICE OF LICENSE
 *
 * This source file is subject to the Open Software License (OSL 3.0).
 * It is available through the world-wide-web at this URL:
 * https://opensource.org/licenses/osl-3.0.php
 * If you are unable to obtain it through the world-wide-web, please send an email
 * to contact@payplug.com so we can send you a copy immediately.
 *
 * DISCLAIMER
 *
 * Do not edit or add to this file if you wish to upgrade PayPlug module to newer
 * versions in the future.
 *
 *  @author    PayPlug SAS
 *  @copyright 2013 - COPYRIGHT_YEAR Payplug SAS
 *  @license   https://opensource.org/licenses/osl-3.0.php  Open Software License (OSL 3.0)
 *  International Registered Trademark & Property of PayPlug SAS
 */
var allow_debug = true, debug = function (str) {
    if (allow_debug) {
        console.log(str);
    }
};
let ipCDNCountdown = 0;

// loader.min.js doesn't fetch widget.min.js (the script that actually sets
// window.oneyMerchantApp) on its own - it only *defines* window.loadOneyWidget(t),
// which must be called to trigger that fetch and get notified once it's done.
// This file is webpack-bundled, so a local helper of the same name doesn't merge
// with that global: it just shadows it, and window.loadOneyWidget never gets
// called - oneyMerchantApp never appears, and callers silently time out. Call the
// official window.loadOneyWidget directly instead, with a bounded timeout kept as
// a safety net (widget.min.js failing/hanging) and to fail gracefully
// (onUnavailable) if the official loader isn't present at all.
function waitForOneyWidget(callback, onUnavailable) {
    if (typeof window.loadOneyWidget !== 'function') {
        if (typeof onUnavailable === 'function') {
            onUnavailable();
        }

        return;
    }

    var settled = false,
        timeout = setTimeout(function () {
            if (!settled) {
                settled = true;
                if (typeof onUnavailable === 'function') {
                    onUnavailable();
                }
            }
        }, 5000);

    window.loadOneyWidget(function () {
        if (settled) {
            return;
        }
        settled = true;
        clearTimeout(timeout);
        callback();
    });
}

// One Page Checkout (ps_onepagecheckout) emits its events on the prestashop object, once per page.
function canBindOpcEvents(bound) {
    return !bound
        && $('#opc-pay-button').length > 0
        && typeof prestashop !== 'undefined'
        && typeof prestashop.on === 'function';
}

var $document, $window, __moduleName__Module = {
    init: function () {
        this.card.init();
        this.order.init();
        this.oney.init();
        this.popup.init();
        this.integrated.init();
        this.integrated.opc.bindEvents();
        this.applepay.opc.bindEvents();
        this.hosted_fields.init();
        this.hosted_fields.opc.bindEvents();
    },
    order: {
        init: function () {
            this.style();
            this.observeOpc();
            this.checkErrors();

            $document.on('click', '.__moduleName__Msg_button', __moduleName__Module.popup.close);
            $document.on('click', '.__moduleName__Msg_declineButton', __moduleName__Module.popup.close);
        },
        style: function () {
            var $options = $('input[data-module-name="__moduleName__"]');
            $options.parents('.payment-option').addClass('__moduleName__PaymentOption')
            $options.each(function () {
                var $form = $('#pay-with-' + this.id + '-form').find('form');
                if ($form.find('input[name=method]').val() == "oney") {
                    const type = $form.find('input[name=__moduleName__Oney_type]').val() || '';
                    if (type.includes("without_fees")) {
                        $('#' + this.id + '-container').addClass('without_fees');
                    } else if (type.includes("with_fees")) {
                        $('#' + this.id + '-container').addClass('with_fees');
                    }
                }
            })
        },
        observeOpc: function () {
            const target = document.getElementById('opc-payment-methods');
            if (!target || typeof MutationObserver === 'undefined') {
                return;
            }

            // The One Page Checkout replaces the payment list, or nodes nested inside it, by AJAX: style each new render once.
            let pending = false;
            new MutationObserver(function () {
                if (pending) {
                    return;
                }
                pending = true;
                window.requestAnimationFrame(function () {
                    pending = false;
                    __moduleName__Module.order.style();
                });
            }).observe(target, {childList: true, subtree: true});
        },
        checkErrors: function () {
            if (typeof check_errors == 'undefined' || !check_errors) {
                return;
            }

            var data = {_ajax: 1, getPaymentErrors: 1};

            $.ajax({
                url: window['__moduleName___ajax_url'] + '?rand=' + new Date().getTime(),
                headers: {"cache-control": "no-cache"},
                type: 'POST',
                async: true,
                cache: false,
                dataType: 'json',
                data: data,
                success: function (data) {
                    if (data.result) {
                        __moduleName__Module.popup.set(data.template);

                        // Select Oney Option
                        var $required = $('.' + __moduleName__Module.oney.required.props.identifier);
                        if ($required.length) {
                            $oneyType = data.errors[0].replace('oney_required_field_', '');
                            var paymentOption = $('input[value=' + $oneyType + ']')
                                .parent('form')
                                .find('button[type=submit]')
                                .attr('id')
                                .replace('pay-with-', '');


                            $('#' + paymentOption).trigger('click');
                        }
                    }
                }
            });
        },
    },
    integrated: {
        props: {
            identifier: '__moduleName__IntegratedPayment',
            cartId: null,
            paymentId: null,
            paymentOptionId: null,
            form: {},
            checkoutForm: null,
            api: null,
            integratedPayment: null,
            token: null,
            notValid: false,
            fieldsInvalid: {
                cardHolder: true,
                pan: true,
                cvv: true,
                exp: true,
            },
            fieldsEmpty: {
                cardHolder: true,
                pan: true,
                cvv: true,
                exp: true,
            },
            save_card: false,
            scheme: null,
            query: null,
            submit: null,
            opcSubmitting: false,
            opcPending: false,
            opcBound: false,
            opcAttempt: 0,
            opcTimer: null,
            paymentStarted: false,
            remountPending: false,
        },
        resolveContext: function () {
            var integrated = __moduleName__Module.integrated,
                $method = $('input[name=method][value=integrated]').first(),
                $wrapper = $method.closest('[id^="pay-with-"][id$="-form"]'),
                $form = $('.' + integrated.props.identifier).first();

            if (!$wrapper.length || !$form.length) {
                return null;
            }

            return {
                optionId: $wrapper.attr('id').replace(/^pay-with-/, '').replace(/-form$/, ''),
                $form: $form,
            };
        },
        teardown: function () {
            var integrated = __moduleName__Module.integrated,
                interrupted = integrated.props.opcSubmitting;

            integrated.props.integratedPayment = null;
            integrated.props.form = {};
            for (var key in integrated.props.fieldsEmpty) {
                integrated.props.fieldsEmpty[key] = true;
                integrated.props.fieldsInvalid[key] = true;
            }
            integrated.opc.release();

            if (interrupted) {
                $('.' + integrated.props.identifier + '_error.-api').addClass('-show');
                addLogger('OPC_PAYMENT_SECTION_RERENDERED : payment attempt interrupted before the payment creation');
            }
        },
        init: function () {
            var integrated = __moduleName__Module.integrated,
                context;

            // The SDK instance that created the payment must stay in place until the payment ends,
            // so the remount is deferred to clear().
            if (integrated.props.paymentStarted) {
                integrated.props.remountPending = true;
                return false;
            }

            context = integrated.resolveContext();
            if (!context) {
                integrated.teardown();
                return false;
            }

            if (!context.$form.data('payplugMounted')) {
                integrated.teardown();
                ipCDNCountdown = 0;
                integrated.props.paymentOptionId = context.optionId;
                context.$form.data('payplugMounted', true);
            }

            integrated.form.init();
        },
        opc: {
            isActive: function () {
                return $('#opc-pay-button').length > 0
                    && typeof window.ps_onepagecheckout === 'object'
                    && window.ps_onepagecheckout !== null
                    && typeof window.ps_onepagecheckout.submitBeforePayment === 'function';
            },
            bindEvents: function () {
                var integrated = __moduleName__Module.integrated;

                if (!canBindOpcEvents(integrated.props.opcBound)) {
                    return;
                }
                integrated.props.opcBound = true;

                prestashop.on('opcPaymentMethodsUpdated', function () {
                    integrated.init();
                });
                prestashop.on('opcPaymentMethodSelected', function (payload) {
                    if (payload && payload.paymentOptionId === integrated.props.paymentOptionId) {
                        integrated.form.set();
                    }
                });
                document.addEventListener('click', integrated.opc.onPayClick, true);
            },
            hasUncheckedTerms: function () {
                return Array.prototype.some.call(document.querySelectorAll('input[name^="conditions_to_approve"]'), function (input) {
                    return !input.checked;
                });
            },
            release: function () {
                var integrated = __moduleName__Module.integrated;
                integrated.props.submited = false;
                integrated.props.opcSubmitting = false;
                integrated.props.opcPending = false;
                integrated.props.opcAttempt++;
                integrated.opc.stopTimer();
            },
            submitTimeout: 30000,
            startTimer: function () {
                var integrated = __moduleName__Module.integrated;

                integrated.opc.stopTimer();
                integrated.props.opcTimer = setTimeout(function () {
                    integrated.props.opcTimer = null;
                    if (integrated.props.paymentStarted || !integrated.props.opcSubmitting) {
                        return;
                    }
                    integrated.opc.release();
                    $('.' + integrated.props.identifier + '_error.-api').addClass('-show');
                    addLogger('OPC_SUBMIT_TIMEOUT : card validation or checkout save did not settle');
                }, integrated.opc.submitTimeout);
            },
            stopTimer: function () {
                var integrated = __moduleName__Module.integrated;

                if (integrated.props.opcTimer !== null) {
                    clearTimeout(integrated.props.opcTimer);
                    integrated.props.opcTimer = null;
                }
            },
            // Runs before the One Page Checkout's own pay button handler, which would hand the payment
            // over to the form action and lock the checkout even when the card is invalid.
            onPayClick: function (event) {
                var integrated = __moduleName__Module.integrated,
                    button = event.target.closest ? event.target.closest('#opc-pay-button') : null,
                    checked;

                if (!button || button.disabled) {
                    return;
                }
                checked = document.querySelector('input[name="payment-option"]:checked');
                if (!integrated.opc.isActive() || !checked || checked.id !== integrated.props.paymentOptionId) {
                    return;
                }
                // Unaccepted terms are left to the One Page Checkout's own handler, which this click would skip.
                if (integrated.opc.hasUncheckedTerms()) {
                    return;
                }

                event.preventDefault();
                event.stopImmediatePropagation();

                if (integrated.props.opcSubmitting) {
                    return;
                }
                if (!integrated.props.integratedPayment) {
                    $('.' + integrated.props.identifier + '_error.-api').addClass('-show');
                    addLogger('OPC_INTEGRATED_NOT_MOUNTED : card fields not mounted at pay time');
                    return;
                }

                integrated.props.opcSubmitting = true;
                integrated.props.opcPending = true;
                integrated.opc.startTimer();
                integrated.props.integratedPayment.validateForm();
            },
            // submitBeforePayment() resolves the same way whether the checkout was saved or not. A save
            // ends with a form validation event (valid when the save succeeded); a refused precondition or
            // a reload emits none, a failed request emits an opcSubmit error, and server field errors with
            // no matching field are rendered as a new validation alert. Resolves 'saved' or the reason it was not.
            beforePayment: function () {
                var alertSelector = '.js-opc-validation-error',
                    alertsBefore = Array.prototype.slice.call(document.querySelectorAll(alertSelector)),
                    hasNewAlert = function () {
                        return Array.prototype.some.call(document.querySelectorAll(alertSelector), function (node) {
                            return alertsBefore.indexOf(node) === -1;
                        });
                    },
                    failed = false,
                    isValid = null,
                    onError = function (payload) {
                        if (!payload || payload.eventType === 'opcSubmit') {
                            failed = true;
                        }
                    },
                    onFailed = function () {
                        failed = true;
                    },
                    onValidated = function (payload) {
                        isValid = !!(payload && payload.isValid);
                    },
                    stopListening = function () {
                        prestashop.removeListener('handleError', onError);
                        prestashop.removeListener('opcSubmitFailed', onFailed);
                        prestashop.removeListener('opcFormValidated', onValidated);
                    };

                prestashop.on('handleError', onError);
                prestashop.on('opcSubmitFailed', onFailed);
                prestashop.on('opcFormValidated', onValidated);

                return Promise.resolve()
                    .then(function () {
                        return window.ps_onepagecheckout.submitBeforePayment();
                    })
                    .then(function () {
                        if (failed) {
                            return 'request-failed';
                        }
                        if (hasNewAlert()) {
                            return 'new-alert';
                        }
                        if (isValid === null) {
                            return 'no-validation-event';
                        }
                        return isValid ? 'saved' : 'invalid-form';
                    }, function (e) {
                        addLogger('OPC_SUBMIT_BEFORE_PAYMENT_FAILED : ' + (e && e.message ? e.message : 'unknown'));
                        return 'rejected';
                    })
                    .then(function (outcome) {
                        stopListening();
                        return outcome;
                    });
            },
        },
        form: {
            init: function () {
                var integrated = __moduleName__Module.integrated,
                    payment_option_id = integrated.props.paymentOptionId;

                if (typeof $document == 'undefined') {
                    return false;
                }

                if ($('#' + payment_option_id).prop('checked')) {
                    integrated.form.set();
                }

                $document.off('click.payplugIntegrated');
                $document.on('click.payplugIntegrated', '#' + payment_option_id, integrated.form.set);
            },
            proceed: function () {
                var integrated = __moduleName__Module.integrated,
                    attempt = integrated.props.opcAttempt;

                if (!integrated.props.opcPending) {
                    integrated.form.getPaymentId();
                    return;
                }

                integrated.opc.beforePayment().then(function (outcome) {
                    if (attempt !== integrated.props.opcAttempt) {
                        return;
                    }
                    if (outcome !== 'saved') {
                        if (outcome !== 'rejected') {
                            addLogger('OPC_SUBMIT_BEFORE_PAYMENT_NOT_SAVED : ' + outcome);
                        }
                        integrated.opc.release();
                        // Field errors, a failed request and a new alert are shown by the One Page Checkout; a rejected
                        // submit and a missing validation event are not.
                        if (outcome === 'no-validation-event' || outcome === 'rejected') {
                            $('.' + integrated.props.identifier + '_error.-api').addClass('-show');
                        }
                        return;
                    }
                    integrated.form.getPaymentId();
                });
            },
            clear: function (clear) {
                // confirm creation integrated paiement or show fail popup
                var integrated = __moduleName__Module.integrated;
                integrated.props.paymentStarted = false;
                integrated.opc.release();

                if (clear) {
                    let {form} = integrated.props;
                    form.cardHolder.clear();
                    form.pan.clear();
                    form.cvv.clear();
                    form.exp.clear();
                    $('.' + integrated.props.identifier + '_container.-saveCard')
                        .removeClass('-checked')
                        .find('input')
                        .prop('checked', false);
                }

                // unchecked tos
                integrated.form.untickTerms();

                if (integrated.props.remountPending) {
                    integrated.props.remountPending = false;
                    integrated.init();
                }
            },
            confirm: function (token) {
                __moduleName__Module.tools.loadSpinner();
                // confirm creation integrated paiement or show fail popup
                var integrated = __moduleName__Module.integrated;
                if (integrated.props.query != null) {
                    integrated.props.query.abort();
                    integrated.props.query = null;
                }

                integrated.props.query = $.ajax({
                    type: 'POST',
                    url: window['__moduleName___ajax_url'],
                    dataType: 'json',
                    data: {
                        _ajax: 1,
                        confirmPayment: 1,
                        cart_id: integrated.props.cart_id,
                        pay_id: token,
                    },
                    error: function (jqXHR, textStatus, errorThrown) {
                        console.log(jqXHR, textStatus, errorThrown);
                        integrated.form.clear();
                    },
                    success: function (data) {
                        __moduleName__Module.tools.removeSpinner();
                        if (data.result) {
                            window.location.href = data.return_url;
                        } else {
                            $('.' + integrated.props.identifier + '_error.-payment')
                                .text(integratedPaymentError)
                                .addClass('-show');
                            integrated.form.clear(true);
                            return false;
                        }
                    },
                });
            },
            field: {
                init: function () {
                    var integrated = __moduleName__Module.integrated,
                        field = integrated.form.field,
                        form = integrated.props.form;

                    form.cardHolder.onChange(function (event) {
                        if (!event.valid) {
                            field.error('cardHolder');
                            integrated.props.fieldsEmpty['cardHolder'] = 'FIELD_EMPTY' == event.error.name;
                            integrated.props.fieldsInvalid['cardHolder'] = 'INVALID_CARDHOLDER' == event.error.name;
                        } else {
                            field.valid('cardHolder');
                            integrated.props.fieldsEmpty['cardHolder'] = false;
                            integrated.props.fieldsInvalid['cardHolder'] = false;
                        }
                    });
                    form.pan.onChange(function (event) {
                        if (!event.valid) {
                            field.error('pan');
                            integrated.props.fieldsEmpty['pan'] = 'FIELD_EMPTY' == event.error.name;
                            integrated.props.fieldsInvalid['pan'] = 'INVALID_CARD_NUMBER' == event.error.name;
                        } else {
                            field.valid('pan');
                            integrated.props.fieldsEmpty['pan'] = false;
                            integrated.props.fieldsInvalid['pan'] = false;
                        }
                    });
                    form.cvv.onChange(function (event) {
                        if (!event.valid) {
                            field.error('cvv');
                            integrated.props.fieldsEmpty['cvv'] = 'FIELD_EMPTY' == event.error.name;
                            integrated.props.fieldsInvalid['cvv'] = 'INVALID_CVV' == event.error.name;
                        } else {
                            field.valid('cvv');
                            integrated.props.fieldsEmpty['cvv'] = false;
                            integrated.props.fieldsInvalid['cvv'] = false;
                        }
                    });
                    form.exp.onChange(function (event) {
                        if (!event.valid) {
                            field.error('exp');
                            integrated.props.fieldsEmpty['exp'] = 'FIELD_EMPTY' == event.error.name;
                            integrated.props.fieldsInvalid['exp'] = 'INVALID_EXPIRATION_DATE' == event.error.name;
                        } else {
                            field.valid('exp');
                            integrated.props.fieldsEmpty['exp'] = false;
                            integrated.props.fieldsInvalid['exp'] = false;
                        }
                    });

                    form.cardHolder.onFocus(function (event) {
                        field.focus('cardHolder');
                    });
                    form.pan.onFocus(function () {
                        field.focus('pan');
                    });
                    form.cvv.onFocus(function () {
                        field.focus('cvv');
                    });
                    form.exp.onFocus(function () {
                        field.focus('exp');
                    });

                    form.cardHolder.onBlur(function (event) {
                        field.blur('cardHolder');
                    });
                    form.pan.onBlur(function () {
                        field.blur('pan');
                    });
                    form.cvv.onBlur(function () {
                        field.blur('cvv');
                    });
                    form.exp.onBlur(function () {
                        field.blur('exp');
                    });
                },
                error: function (type) {
                    if (!type || typeof type == undefined) {
                        return false;
                    }
                    var integrated = __moduleName__Module.integrated;
                    $('.' + integrated.props.identifier + '_error.-' + type + ' span.invalidField').removeClass('-hide');
                    $('.' + integrated.props.identifier + '_container.-' + type).addClass('-invalid');
                },
                blur: function (type) {
                    if (!type || typeof type == undefined) {
                        return false;
                    }
                    var integrated = __moduleName__Module.integrated;
                    $('.' + integrated.props.identifier + '_container.-' + type).removeClass('-focus');
                    if ($('.' + integrated.props.identifier + '_container.-' + type).is('.integrated_payment_error')) {
                        integrated.form.field.error(type);
                    }
                },
                focus: function (type) {
                    if (!type || typeof type == undefined) {
                        return false;
                    }
                    var integrated = __moduleName__Module.integrated;
                    $('.' + integrated.props.identifier + '_container.-' + type).addClass('-focus').removeClass('-invalid');
                    $('.' + integrated.props.identifier + '_error.-' + type + ' span.emptyField').addClass('-hide');
                    $('.' + integrated.props.identifier + '_error.-' + type + ' span.invalidField').addClass('-hide');
                    $('.' + integrated.props.identifier + '_error.-fields').removeClass('-show');
                    $('.' + integrated.props.identifier + '_error.-api').removeClass('-show');
                },
                valid: function (type) {
                    if (!type || typeof type == undefined) {
                        return false;
                    }
                    var integrated = __moduleName__Module.integrated;
                    $('.' + integrated.props.identifier + '_error.-' + type + ' span.invalidField').addClass('-hide');
                    $('.' + integrated.props.identifier + '_container.-' + type + ' span.invalidField').removeClass('-invalid');
                },
            },
            getPaymentId: function (event) {
                //create integrated payment id
                var integrated = __moduleName__Module.integrated;
                if (typeof event != 'undefined') {
                    event.preventDefault();
                    event.stopPropagation();
                }

                if (integrated.props.submited) {
                    return;
                }
                integrated.props.submited = true;
                integrated.props.paymentStarted = true;
                integrated.opc.stopTimer();

                integratedPayment = integrated.props.integratedPayment;

                token = integratedPayment.token;
                if (integrated.props.query != null) {
                    integrated.props.query.abort();
                    integrated.props.query = null;
                }

                $('.' + integrated.props.identifier + '_error.-payment').removeClass('-show');
                $('.' + integrated.props.identifier + '_error.-api').removeClass('-show');

                integrated.props.query = $.ajax({
                    type: 'POST',
                    url: window['__moduleName___ajax_url'],
                    dataType: 'json',
                    data: {
                        _ajax: 1,
                        createIP: 1,
                        token: token,
                    },
                    error: function (jqXHR, textStatus, errorThrown) {
                        integrated.form.clear();
                        console.log(jqXHR, textStatus, errorThrown);
                    },
                    success: function (result) {
                        if (result && result.resource_id && integrated.props.remountPending) {
                            // The card fields were re-rendered while the payment was being created: the SDK
                            // instance holding the card data is gone and cannot pay this payment.
                            addLogger('OPC_PAYMENT_SECTION_RERENDERED : card fields removed before the payment could be submitted');
                            integrated.form.clear();
                            $('.' + integrated.props.identifier + '_error.-api').addClass('-show');
                        } else if (result && result.resource_id) {
                            integrated.props.paymentId = result.resource_id;
                            integrated.props.cart_id = result.cart_id;
                            integrated.form.submit();
                        } else if (typeof result.force_reload != 'undefined' && result.force_reload) {
                            window.location.href = result.return_url;
                        } else {
                            __moduleName__Module.popup.set(integratedPaymentError);
                            integrated.form.clear();
                            return false;
                        }
                    },
                });
            },
            reset: function () {
                // confirm creation integrated paiement or show fail popup
                var integrated = __moduleName__Module.integrated,
                    $form = $('.' + integrated.props.identifier),
                    $cardHolder = $form.find('#cardholder'),
                    $pan = $form.find('#pan'),
                    $cvv = $form.find('#cvv'),
                    $exp = $form.find('#exp');

                integrated.form.clear();

                $cardHolder.remove();
                $pan.remove();
                $cvv.remove();
                $exp.remove();
                $form.removeClass('-loaded');

                // unchecked tos
                integrated.form.untickTerms();

                try {
                    integrated.form.set();
                } catch (e) {
                    // @todo find a solution if an error block IP form display
                    if (typeof e.name != 'undefined' && typeof e.message != 'undefined') {
                        addLogger(e.name + " : " + e.message);
                    } else {
                        addLogger("UNKNOWN_ERROR: unable to generate IP form");
                    }
                }
            },
            // The classic checkout hides #payment-confirmation until the terms are ticked again. The One Page
            // Checkout is not told about this untick and its own terms must stay as the customer left them.
            untickTerms: function () {
                if (__moduleName__Module.integrated.opc.isActive()) {
                    return;
                }
                $('input[name="conditions_to_approve[terms-and-conditions]"]').prop('checked', false);
            },
            set: function () {
                var integrated = __moduleName__Module.integrated;

                if (integrated.props.paymentStarted) {
                    return;
                }

                if (typeof Payplug == 'undefined') {
                    if (ipCDNCountdown < 10) {
                        integrated.form.untickTerms();
                        console.log('Waiting for Integrated payment form to load');
                        ipCDNCountdown++;
                        setTimeout(function () {
                            integrated.form.set();
                        }, 1000);
                    }
                    return;
                }

                integrated.props.api = Payplug;

                var api = integrated.props.api,
                    $form = $('.' + integrated.props.identifier),
                    $scheme = $form.find('.-scheme'),
                    $cardHolder = $form.find('.' + integrated.props.identifier + '_container.-cardHolder'),
                    $pan = $form.find('.' + integrated.props.identifier + '_container.-pan'),
                    $cvv = $form.find('.' + integrated.props.identifier + '_container.-cvv'),
                    $exp = $form.find('.' + integrated.props.identifier + '_container.-exp'),
                    $saveCard = $form.find('.-saveCard'),
                    payment_option_id = integrated.props.paymentOptionId;

                // check if form already exists
                if ($form.is('.-loaded')) {
                    return;
                }

                try {
                    var integratedPayment = new Payplug.IntegratedPayment(is_sandbox_mode);
                } catch (e) {
                    if (typeof e.name != 'undefined' && typeof e.message != 'undefined') {
                        addLogger(e.name + " : " + e.message);
                    }
                }

                integrated.props.integratedPayment = integratedPayment;
                integratedPayment.setDisplayMode3ds(api.DisplayMode3ds.LIGHTBOX);

                var input_style = {
                    default: {
                        color: '#2B343D',
                        fontFamily: 'Poppins, sans-serif',
                        fontSize: '14px',
                        textAlign: 'left',
                        '::placeholder': {
                            color: '#969a9f',
                        },
                        ':focus': {
                            color: '#2B343D',
                        },
                    },
                    invalid: {
                        color: '#E91932'
                    },
                };

                form = {
                    integratedPayment: integratedPayment,
                    cardHolder: integratedPayment.cardHolder(
                        $cardHolder.get(0),
                        {
                            placeholder: placeholderCardholder,
                            default: input_style.default,
                            invalid: input_style.invalid
                        }
                    ),
                    pan: integratedPayment.cardNumber(
                        $pan.get(0),
                        {
                            placeholder: placeholderPan,
                            default: input_style.default,
                            invalid: input_style.invalid
                        }
                    ),
                    cvv: integratedPayment.cvv(
                        $cvv.get(0),
                        {
                            placeholder: placeholderCvv,
                            default: input_style.default,
                            invalid: input_style.invalid
                        }
                    ),
                    exp: integratedPayment.expiration(
                        $exp.get(0),
                        {
                            placeholder: placeholderExp,
                            default: input_style.default,
                            invalid: input_style.invalid
                        }
                    ),
                };

                $form.addClass('-loaded');

                $cardHolder.on('click', function (event) {
                    event.preventDefault();
                    event.stopPropagation();
                    form.cardHolder.focus();
                });
                $scheme.find('input').on('click', function (event) {
                    integrated.props.scheme = $(this).val();
                });
                $pan.on('click', function (event) {
                    event.preventDefault();
                    event.stopPropagation();
                    form.pan.focus();
                });
                $exp.on('click', function (event) {
                    event.preventDefault();
                    event.stopPropagation();
                    form.exp.focus();
                });
                $cvv.on('click', function (event) {
                    event.preventDefault();
                    event.stopPropagation();
                    form.cvv.focus();
                });
                $saveCard.find('input').on('change', function () {
                    if ($(this).prop('checked')) {
                        integrated.props.save_card = true;
                        $saveCard.addClass('-checked');
                    } else {
                        integrated.props.save_card = false;
                        $saveCard.removeClass('-checked');
                    }
                });

                integrated.props.form = form;
                // defined all event on form field
                integrated.form.field.init();

                // Once an attempt has been made
                integratedPayment.onCompleted(function (event) {
                    if (typeof event.error != 'undefined' && event.error != null) {
                        integrated.form.clear(true);

                        if (!event.error.hasOwnProperty('name')) {
                            event.error.name = 'API_ERROR';
                        }
                        if (!event.error.hasOwnProperty('message')) {
                            event.error.message = 'A generic error occured';
                        }

                        addLogger(event.error.name + " : " + event.error.message);
                        $('.' + integrated.props.identifier + '_error.-api').addClass('-show');
                        integrated.form.reset();
                    } else {
                        integrated.form.confirm(event.token);
                    }
                });

                // Listen to the validateForm Event
                integratedPayment.onValidateForm(function ({isFormValid}) {
                    if (integratedPayment !== integrated.props.integratedPayment) {
                        return;
                    }
                    if (isFormValid) {
                        integrated.form.proceed();
                    } else {
                        integrated.opc.release();
                        integrated.form.showError();
                    }
                });
                $document.off('submit.payplugIntegrated');
                $document.on('submit.payplugIntegrated', 'form', integrated.form.validate);
            },
            showError: function () {
                // valide integrated payment form
                var integrated = __moduleName__Module.integrated;

                integrated.form.untickTerms();

                // Check if field is empty
                for (var key in integrated.props.fieldsEmpty) {
                    if (integrated.props.fieldsEmpty[key]) {
                        $('.' + integrated.props.identifier + '_error.-' + key + ' span.invalidField').addClass('-hide');
                        $('.' + integrated.props.identifier + '_error.-' + key + ' span.emptyField').removeClass('-hide');
                        $('.' + integrated.props.identifier + '_container.-' + key).addClass('-invalid');
                        integrated.form.untickTerms();
                    }
                }

                // Check if field is invalid
                for (var key in integrated.props.fieldsInvalid) {
                    if (integrated.props.fieldsInvalid[key]) {
                        $('.' + integrated.props.identifier + '_error.-fields').addClass('-show');
                    }
                }
            },
            submit: function () {
                // create an integrated payment

                var integrated = __moduleName__Module.integrated,
                    paymentId = integrated.props.paymentId,
                    integratedPayment = integrated.props.integratedPayment,
                    integratedPaymentScheme = null;

                switch (integrated.props.scheme) {
                    case 'cb':
                        integratedPaymentScheme = Payplug.Scheme.CARTE_BANCAIRE;
                        break;
                    case 'visa':
                        integratedPaymentScheme = Payplug.Scheme.VISA;
                        break;
                    case 'mastercard':
                        integratedPaymentScheme = Payplug.Scheme.MASTERCARD;
                        break;
                    default:
                        integratedPaymentScheme = Payplug.Scheme.AUTO;
                        break;
                }

                integratedPayment.pay(paymentId, integratedPaymentScheme, {save_card: integrated.props.save_card});
            },
            validate: function (event) {
                var integrated = __moduleName__Module.integrated,
                    payment_option_id = integrated.props.paymentOptionId,
                    isIntegrated = payment_option_id == $('input[name="payment-option"]:checked').attr('id');

                // Only handle the integrated payment option form or the integrated card form itself, never any
                // other form of the page (voucher, newsletter...). #pay-with-{id}-form is the wrapper PrestaShop
                // submits on "Order" click (see order.init), and it only holds the option form: this relies on
                // themes not nesting unrelated forms inside it, which would bypass this guard.
                if (typeof event != 'undefined') {
                    var target = event.target;
                    if (!target.closest('#pay-with-' + payment_option_id + '-form')
                        && !target.classList.contains(integrated.props.identifier)) {
                        return;
                    }
                }

                if (!$('#payment-confirmation:visible').length) {
                    return;
                }

                if (typeof event != 'undefined' && isIntegrated) {
                    event.preventDefault();
                    event.stopPropagation();
                }

                if (isIntegrated) {
                    integratedPayment = integrated.props.integratedPayment;
                    integratedPayment.validateForm();
                }
            }
        },
    },
    applepay: {
        props: {
            identifier: '__moduleName__ApplePay',
            query: null,
            workflow: 'checkout',
            session: null,
            request: null,
            cancelled: false,
            opcBound: false,
            opcFormValid: null,
            address: {
                locality: null,
                country: null,
                postalCode: null,
                administrativeArea: null,
                countryCode: null
            },
            carrier: {
                amount: null,
                detail: null,
                identifier: null,
                label: null
            },
        },
        set: (key, value) => {
            const {applepay} = __moduleName__Module;
            applepay.props[key] = value;
        },
        init: () => {
            const {applepay} = __moduleName__Module;
            applepay.display();
            applepay.handler();
        },
        selectedMethod: () => {
            const payment_method_id = $('input[name="payment-option"]:checked').attr('id');
            return $('#pay-with-' + payment_method_id + '-form input[name="method"]').val();
        },
        handler: () => {
            const {applepay} = __moduleName__Module,
                {workflow} = applepay.props;
            $('apple-pay-button, #payment-confirmation button')
                .off('click.__moduleName__ApplePay')
                .on('click.__moduleName__ApplePay', function (event) {
                    $(this).fadeOut(10).fadeIn(10);

                    if ('applepay' == applepay.selectedMethod() || 'checkout' != workflow) {
                        event.preventDefault();
                        event.stopPropagation();
                        applepay.createSession();
                    }
                });
        },
        opc: {
            bindEvents: () => {
                const {applepay} = __moduleName__Module;
                if (applepay.props.opcBound) {
                    return;
                }
                applepay.props.opcBound = true;
                if (typeof prestashop !== 'undefined' && typeof prestashop.on === 'function') {
                    prestashop.on('opcFormValidated', (payload) => {
                        applepay.props.opcFormValid = !!(payload && payload.isValid);
                    });
                }
                document.addEventListener('click', applepay.opc.onPayClick, true);
            },
            // Runs before the One Page Checkout's own pay button handler, which saves the checkout and then
            // submits the option form instead of starting the Apple Pay session within the click.
            onPayClick: (event) => {
                const {applepay, integrated} = __moduleName__Module,
                    button = event.target.closest ? event.target.closest('#opc-pay-button') : null;

                if (!button
                    || button.disabled
                    || !integrated.opc.isActive()
                    || 'applepay' !== applepay.selectedMethod()) {
                    return;
                }

                if (typeof window.ApplePaySession !== 'function') {
                    event.preventDefault();
                    event.stopImmediatePropagation();
                    return applepay.error();
                }

                // A checkout the One Page Checkout does not report as valid is left to its own handler, which shows the errors.
                if (true !== applepay.props.opcFormValid || integrated.opc.hasUncheckedTerms()) {
                    return;
                }

                event.preventDefault();
                event.stopImmediatePropagation();
                applepay.createSession();
            },
        },
        display: () => {
            let {applepay} = __moduleName__Module,
                {identifier, workflow} = applepay.props,
                $wrapper = $('.' + identifier + '_wrapper');
            if (!$wrapper.length) {
                return;
            }

            const applepay_allowed = typeof window.ApplePaySession == 'function' && window.ApplePaySession.canMakePayments();

            switch (workflow) {
                case 'shopping-cart':
                case 'product':
                    if (applepay_allowed) {
                        $wrapper.addClass('-visible');
                    }
                    break;
                case 'checkout':
                default:
                    const additionalInformationId = $wrapper.closest('.js-additional-information, .additional-information').attr('id');
                    if (!applepay_allowed && additionalInformationId) {
                        $('#' + additionalInformationId.replace(/-additional-information$/, '-container')).addClass('-hidden');
                    }
                    break;
            }
        },
        createSession: async () => {
            // Get PaymentRequest data
            const {applepay} = __moduleName__Module,
                {workflow} = applepay.props;

            if (typeof window.ApplePaySession !== 'function') {
                return applepay.error();
            }

            const request = applepay.getRequestDatas();

            // No request is sent without workflow or while a session is already in progress
            if (typeof request === 'undefined') {
                return;
            }

            // The payment request has been refused (e.g. a product can't be ordered regarding its stock)
            if (null === request || false === request.result) {
                return applepay.error();
            }

            // Define the default carrier
            if (typeof request.carriers != 'undefined' && request.carriers.length) {
                applepay.props.carrier = request.carriers[0];
            }

            // Create ApplePaySession
            let apple_pay_request = {
                "countryCode": request.country_code,
                "currencyCode": request.currency_code,
                "merchantCapabilities": [
                    "supports3DS"
                ],
                "supportedNetworks": [
                    "cartesBancaires",
                    "visa",
                    "masterCard"
                ],
                "supportedTypes": [
                    "debit",
                    "credit"
                ],
                "total": {
                    "label": request.total.label,
                    "type": "final",
                    "amount": request.total.amount
                },
                'applicationData': btoa(JSON.stringify({
                    'apple_pay_domain': request.apple_pay_domain
                })),
            }

            if ('checkout' != workflow) {
                apple_pay_request.shippingMethods = request.carriers;
                apple_pay_request.lineItems = request.line_items;
                apple_pay_request.requiredBillingContactFields = [
                    'postalAddress',
                    'name',
                ];
                apple_pay_request.requiredShippingContactFields = [
                    "postalAddress",
                    "name",
                    "phone",
                    "email"
                ];
            }

            const session = new ApplePaySession(4, apple_pay_request);
            applepay.props.session = session;
            applepay.props.cancelled = false;
            applepay.getPaymentRequest();
        },
        beginSession: (request) => {
            let {applepay} = __moduleName__Module;
            if (typeof request == 'undefined') {
                return applepay.error();
            }
            applepay.props.request = request;
            applepay.props.session.onvalidatemerchant = applepay.sessionHandler.onvalidatemerchant;
            applepay.props.session.onshippingcontactselected = applepay.sessionHandler.onshippingcontactselected;
            applepay.props.session.onshippingmethodselected = applepay.sessionHandler.onshippingmethodselected;
            applepay.props.session.onpaymentauthorized = applepay.sessionHandler.onpaymentauthorized;
            applepay.props.session.oncancel = applepay.sessionHandler.oncancel;
            applepay.props.session.begin();
        },
        getPaymentRequest: () => {
            const {applepay} = __moduleName__Module,
                {workflow, query} = applepay.props;
            if (query != null) {
                query.abort();
            }
            applepay.props.query = $.ajax({
                method: "POST",
                url: applePayMerchantSessionAjaxURL,
                data: {
                    workflow: workflow,
                    method: 'applepay',
                    id_cart: applePayIdCart
                },
                beforeSend: () => {
                    $('#apple-pay-button').css('pointer-events', 'none');
                },
                success: (result) => {
                    const request = JSON.parse(result);
                    return applepay.beginSession(request);
                },
                error: () => {
                    return applepay.error();
                }
            });
        },
        getRequestDatas: () => {
            let {applepay} = __moduleName__Module,
                {workflow} = applepay.props;

            if (!workflow) {
                return;
            }

            if (applepay.props.session != null) {
                return;
            }

            if (applepay.props.query != null) {
                applepay.props.query.abort();
                applepay.props.query = null;
            }
            let data = {
                workflow: workflow,
            }

            // The checkout may not have saved the carrier shown on the page yet
            if (workflow === 'checkout') {
                const $delivery_option = $('input[name^="delivery_option"]:checked');
                if ($delivery_option.length) {
                    data.delivery_option = $delivery_option.first().val();
                }
            }

            // Check if it's on the product page and add product-related data
            if (workflow === 'product' && $('#product_page_product_id').length) {
                data.empty_cart = true;
                var $product_form = $('#add-to-cart-or-refresh'),
                    form_data = $product_form.serializeArray();
                form_data.map(function (field) {
                    data[field.name] = field.value;
                });
            }
            let response_data;
            applepay.props.query = $.ajax({
                method: "POST",
                url: applePayPaymentRequestAjaxURL,
                async: false,
                data: data,
                success: function (result) {
                    response_data = JSON.parse(result);
                },
                error: function () {
                    response_data = null;
                }
            });
            return response_data;
        },
        getUpdatedRequest: () => {
            const {applepay} = __moduleName__Module,
                {workflow, carrier, address, query} = applepay.props;
            if (query != null) {
                query.abort();
            }
            let request = null;
            applepay.props.query = $.ajax({
                method: "POST",
                url: payplug_ajax_url,
                async: false,
                dataType: 'json',
                data: {
                    _ajax: 1,
                    method: 'applepayUpdate',
                    applepayUpdate: 1,
                    workflow: workflow,
                    carrier: carrier,
                    address: address,
                },
                success: (datas) => {
                    request = !datas.result ? null : datas.request;
                },
                error: () => {
                    request = null;
                }
            });
            return request;
        },
        sessionHandler: {
            onvalidatemerchant: async (event) => {
                const {applepay} = __moduleName__Module,
                    {session, request} = applepay.props;
                try {
                    const merchantSession = await request.apiResponse.merchant_session;
                    session.completeMerchantValidation(merchantSession);
                } catch (err) {
                    console.log('onvalidatemerchant: ', err);
                }
            },
            onshippingmethodselected: (event) => {
                const {applepay} = __moduleName__Module,
                    {session} = applepay.props,
                    {shippingMethod} = event;

                applepay.props.carrier = shippingMethod;

                const request = applepay.getUpdatedRequest();
                if (!request) {
                    return applepay.abortSession();
                }
                const update = {
                    'newTotal': {
                        "label": request.total.label,
                        "type": "final",
                        "amount": request.total.amount
                    },
                    'newLineItems': request.line_items,
                };

                try {
                    session.completeShippingMethodSelection(update);
                } catch (err) {
                    console.log('onshippingmethodselected: ', err);
                }
            },
            onshippingcontactselected: (event) => {
                const {applepay} = __moduleName__Module,
                    {session} = applepay.props,
                    {shippingContact} = event;

                applepay.props.address = {
                    locality: shippingContact.locality,
                    country: shippingContact.country,
                    postalCode: shippingContact.postalCode,
                    administrativeArea: shippingContact.administrativeArea,
                    countryCode: shippingContact.countryCode,
                };

                const request = applepay.getUpdatedRequest();
                if (!request) {
                    return applepay.abortSession();
                }
                const update = {
                    'newTotal': {
                        "label": request.total.label,
                        "type": "final",
                        "amount": request.total.amount
                    },
                    'newLineItems': request.line_items,
                    'newShippingMethods': request.carriers,
                };
                try {
                    session.completeShippingContactSelection(update);
                } catch (err) {
                    console.log('onshippingcontactselected: ', err);
                }
            },
            onpaymentauthorized: (event) => {
                const {applepay} = __moduleName__Module,
                    {session, carrier} = applepay.props,
                    {payment} = event;

                const failPayment = () => {
                    try {
                        session.completePayment({"status": ApplePaySession.STATUS_FAILURE});
                    } finally {
                        // Abort the payment resource and restore the previous cart, even if the payment sheet is already closed
                        applepay.sessionHandler.oncancel();
                    }
                };

                // Define ApplePayPaymentAuthorizationResult
                $.ajax({
                    method: "POST",
                    url: payplug_ajax_url,
                    data: {
                        _ajax: 1,
                        params: {
                            token: payment.token,
                            user: {
                                billing: payment.billingContact,
                                shipping: payment.shippingContact,
                            },
                            carrier: carrier,
                            pay_id: applepay.props.request.idPayment,
                            workflow: applepay.props.workflow,
                        },
                        patchPayment: 1,
                        method: 'applepayPatch',
                    },
                    dataType: 'json',
                    success: (result) => {
                        // Never leave the payment sheet hanging on an unexpected answer
                        if (!result || !result.result) {
                            return failPayment();
                        }

                        session.completePayment({"status": ApplePaySession.STATUS_SUCCESS});
                        window.location.replace(result.return_url);
                    },
                    error: () => {
                        console.log('onpaymentauthorized: An error occured');
                        failPayment();
                    }
                })
            },
            oncancel: (event) => {
                // Payment canceled by WebKit
                let {applepay} = __moduleName__Module;

                // The cancel flow can be triggered by the module (abortSession, refused payment) then by WebKit for the same session
                if (applepay.props.cancelled) {
                    return;
                }
                applepay.props.cancelled = true;

                if (applepay.props.query != null) {
                    applepay.props.query.abort();
                    applepay.props.query = null;
                }
                applepay.props.query = $.ajax({
                    method: "POST",
                    url: payplug_ajax_url,
                    async: false,
                    dataType: 'json',
                    data: {
                        _ajax: 1,
                        applepayCancel: 1,
                        method: 'applepayCancel',
                        workflow: applepay.props.workflow,
                    },
                    success: () => {
                        applepay.error();
                    },
                    error: () => {
                        applepay.error();
                    },
                });
            },
        },
        abortSession: () => {
            // The updated request has been refused (e.g. a product can't be ordered regarding its stock anymore)
            const {applepay} = __moduleName__Module;
            try {
                applepay.props.session.abort();
            } catch (err) {
                console.log('abortSession: ', err);
            }
            applepay.sessionHandler.oncancel();
        },
        error: () => {
            let {applepay} = __moduleName__Module;
            $('#apple-pay-button').css('pointer-events', 'auto');
            applepay.props.session = null;
            applepay.props.datas = null;
            __moduleName__Module.popup.set(payplug_transaction_error_message);
        }
    },
    card: {
        props: {
            identifier: '__moduleName__Card',
            query: null,
            id_card: 0,
            type: 'card',
        },
        init: function () {
            var card = __moduleName__Module.card,
                identifier = card.props.identifier;

            $document.on('click', '.' + identifier + '_delete', __moduleName__Module.card.delete)
                .on('click', 'button[name="__moduleName__ConfirmDelete"]', __moduleName__Module.card.confirm);
        },
        //display first pop to confirm card deletion
        delete: function (event) {
            event.preventDefault();
            event.stopPropagation();
            var $elem = $(this);
            __moduleName__Module.card.props.id_card = $elem.data('id_card');
            // Retail API card (payplug_card) or UHF alias (payplug_unified_alias): ids can collide.
            __moduleName__Module.card.props.type = 'alias' === $elem.data('type') ? 'alias' : 'card';
            __moduleName__Module.popup.set(card_confirm_deleted_msg);
        },
        //display second popup to announce the card's deletion success
        confirm: function (event) {

            event.preventDefault();
            event.stopPropagation();
            var card = __moduleName__Module.card,
                id_card = card.props.id_card,
                type = card.props.type,
                param = 'alias' === type ? 'pa' : 'pc',
                url = window['__moduleName___delete_card_url'] + '&' + param + '=' + id_card,
                identifier = card.props.identifier,
                data = {delete: 1};

            data[param] = id_card;

            $.ajax({
                type: 'POST',
                url: url,
                dataType: 'json',
                data: data,
                error: function (jqXHR, textStatus, errorThrown) {
                    console.log(jqXHR, textStatus, errorThrown);
                },
                success: function (result) {
                    if (result) {
                        $('.' + identifier + '[data-type="' + type + '"][data-id_card="' + id_card + '"]').remove();
                        __moduleName__Module.popup.setDeleteCardPopup(card_deleted_msg);
                    }
                }
            });
        },
    },
    oney: {
        props: {
            query: null,
        },
        init: function () {
            if (typeof window['__moduleName___oney'] == 'undefined' || !window['__moduleName___oney']) {
                return;
            }
            var oney = __moduleName__Module.oney;

            this.cta.init();
            this.required.init();
            this.checkout.init();
            this.checkout.opc.bindEvents();

            oney.load();

            prestashop.on('updatedCart', oney.load).on('updatedProduct', oney.load);
        },
        // Fetch eligibility (allowed country/amount) and the amount to pass to the
        // official Oney widget: the widget itself computes the schedule, this module
        // no longer calls Oney's simulation API.
        load: function () {
            var oney = __moduleName__Module.oney,
                data = {
                    _ajax: 1,
                    isOneyElligible: 1,
                };

            // check if context is product page
            if ($('#product_page_product_id').length) {
                var $product_form = $('#add-to-cart-or-refresh'),
                    form_data = $product_form.serializeArray();
                form_data.map(function (field) {
                    data[field.name] = field.value;
                })
            }

            // clear current query if exists
            if (oney.props.query !== null) {
                oney.props.query.abort();
            }

            oney.props.query = $.ajax({
                url: window['__moduleName___ajax_url'] + '?rand=' + new Date().getTime(),
                headers: {"cache-control": "no-cache"},
                type: 'POST',
                async: true,
                cache: false,
                dataType: 'json',
                data: data,
                success: function (data) {
                    oney.cta.props.amount = data.amount || 0;
                    if (data.result) {
                        oney.cta.enable();
                    } else {
                        oney.cta.disable();
                    }
                },
                error: function () {
                    oney.cta.disable();
                }
            });
        },
        cta: {
            props: {
                identifier: '__moduleName__OneyCta',
                amount: 0
            },
            init: function () {
                var cta = this;
                $document.on('click', '.' + cta.props.identifier + '_button', cta.open);
            },
            enable: function () {
                $('.' + __moduleName__Module.oney.cta.props.identifier + '_button').removeClass('-disabled');
            },
            disable: function () {
                $('.' + __moduleName__Module.oney.cta.props.identifier + '_button').addClass('-disabled');
            },
            // Loads the official Oney loader (once) then opens the Oney-hosted
            // simulation pop-in — Payplug no longer renders its own pop-in markup.
            open: function (event) {
                event.preventDefault();
                event.stopPropagation();

                var cta = __moduleName__Module.oney.cta;
                if ($(event.currentTarget).is('.-disabled')) {
                    return;
                }

                // merchant_guid can be missing (e.g. no Oney metadata for the shop's
                // home country, and no allowed country has one either): the widget
                // can't initialize without it, so disable the CTA instead of calling
                // it with a broken value.
                if (!window['__moduleName___oney_merchant_guid']) {
                    cta.disable();

                    return;
                }

                // The account only has codes for the other fee mode: without a filter,
                // Oney's default offer could be one the merchant did not choose.
                if (window['__moduleName___oney_popin_disabled']) {
                    cta.disable();

                    return;
                }

                var options = {
                    country: window['__moduleName___oney_country'],
                    language: window['__moduleName___oney_language'],
                    merchant_guid: window['__moduleName___oney_merchant_guid'],
                    payment_amount: cta.props.amount,
                    errorCallback: function () {
                        cta.disable();
                    }
                };

                // Only filter by business_transaction_codes when we actually have some:
                // filtering on an empty list is invalid and Oney's API rejects it. With
                // no filter, Oney falls back to its own default offer for the merchant.
                var business_transaction_codes = window['__moduleName___oney_business_transaction_codes'];
                if (business_transaction_codes && business_transaction_codes.length) {
                    options.filter_by = 'business_transaction_codes';
                    options.business_transaction_codes = business_transaction_codes;
                }

                payplug_utilities.loadScript(window['__moduleName___oney_loader_url'], function () {
                    waitForOneyWidget(function () {
                        oneyMerchantApp.loadSimulationPopin({options: options});
                    }, function () {
                        // oneyMerchantApp never showed up after the loader ran: keep the
                        // page usable, just don't offer a schedule that can't be trusted.
                        cta.disable();
                    });
                }, function () {
                    // Oney unavailable (loader blocked/unreachable): keep the page usable,
                    // just don't offer a schedule that can't be trusted.
                    cta.disable();
                });
            },
        },
        // Checkout: inline section injected by Oney into our placeholder(s), one per
        // Oney payment option (x3/x4, with/without fees), each filtered by its own
        // single business_transaction_code — a legal requirement.
        checkout: {
            props: {
                identifier: '__moduleName__OneyCheckout',
                clickBound: false,
                opcBound: false,
                seq: 0,
            },
            init: function () {
                this.bindGlobalClick();
                this.mount();
            },
            // Mount each placeholder once per set of values: a placeholder re-rendered
            // with another amount (One Page Checkout carrier/address change) is mounted
            // again, an unchanged one is skipped.
            mount: function () {
                const checkout = __moduleName__Module.oney.checkout;
                $('.' + checkout.props.identifier).each(function () {
                    const $placeholder = $(this),
                        key = checkout.key($placeholder),
                        previous_key = $placeholder.data('oneyKey');

                    if (previous_key === key) {
                        return;
                    }
                    if (previous_key) {
                        // Reused node: clear the previous schedule, possibly hidden by a failed load.
                        $placeholder.removeData('oneyKey oneyMount').empty().show();
                    }
                    // A mount id, not the key alone: the same values can come back on this node
                    // while an earlier load for them is still pending.
                    const mount = ++checkout.props.seq;

                    $placeholder.data('oneyKey', key).data('oneyMount', mount);
                    checkout.setMountId($placeholder, mount);
                    checkout.load($placeholder);
                });
            },
            // Oney fills the placeholder found by id when its own request completes: an id
            // unique to each mount keeps the response of an earlier mount out of a newer render.
            setMountId: function ($placeholder, mount) {
                const base_id = __moduleName__Module.oney.checkout.baseId($placeholder);

                if (base_id) {
                    $placeholder.attr('id', base_id + '-mount-' + mount);
                }
            },
            baseId: function ($placeholder) {
                return ($placeholder.attr('id') || '').replace(/-mount-\d+$/, '');
            },
            key: function ($placeholder) {
                return [
                    __moduleName__Module.oney.checkout.baseId($placeholder),
                    $placeholder.attr('data-business-transaction-code'),
                    $placeholder.attr('data-payment-amount'),
                    $placeholder.attr('data-country'),
                    $placeholder.attr('data-merchant-guid'),
                ].join('|');
            },
            isCurrent: function ($placeholder, key, mount) {
                return document.body.contains($placeholder[0])
                    && $placeholder.data('oneyKey') === key
                    && $placeholder.data('oneyMount') === mount;
            },
            hideIfCurrent: function ($placeholder, key, mount) {
                if (__moduleName__Module.oney.checkout.isCurrent($placeholder, key, mount)) {
                    $placeholder.hide();
                }
            },
            opc: {
                bindEvents: function () {
                    const checkout = __moduleName__Module.oney.checkout;

                    if (!canBindOpcEvents(checkout.props.opcBound)) {
                        return;
                    }
                    checkout.props.opcBound = true;

                    prestashop.on('opcPaymentMethodsUpdated', function () {
                        checkout.mount();
                    });
                },
            },
            bindGlobalClick: function () {
                if (this.props.clickBound) {
                    return;
                }
                this.props.clickBound = true;

                // The Oney widget can detach its own popin from the DOM (as part of its
                // close handler) before the click event finishes bubbling. When that
                // happens, PrestaShop's checkout-step click handler (bound on the
                // .checkout-step containers) can no longer resolve $(target).closest('.checkout-step'),
                // which wipes -current/js-current-step from every step instead of
                // restoring it to the payment step, collapsing the whole checkout.
                // This listener is bound without the capture flag, so it runs on the
                // bubble phase after every other click handler (Oney's own included) has
                // already run. If nothing ended up marked current, restore the payment
                // step instead of blocking propagation, which would also prevent Oney's
                // own handler (e.g. its close button) from running at all.
                document.addEventListener('click', function (e) {
                    if (!e.target.closest('#showOneyWidgetAsModal, .oney-modal')) {
                        return;
                    }
                    if (!$('.checkout-step.-current').length) {
                        $('#checkout-payment-step').addClass('-current js-current-step');
                    }
                });
            },
            load: function ($placeholder) {
                const id = $placeholder.attr('id'),
                    business_transaction_code = $placeholder.attr('data-business-transaction-code'),
                    payment_amount = parseFloat($placeholder.attr('data-payment-amount')),
                    // The buyer's delivery country (and its matching merchant_guid) can
                    // differ from the shop's company_iso for multi-country merchants: use
                    // the same country server-side resolved the business_transaction_code
                    // for, not the shop-wide globals used by the PDP/cart pop-in.
                    country = $placeholder.attr('data-country'),
                    merchant_guid = $placeholder.attr('data-merchant-guid'),
                    key = $placeholder.data('oneyKey'),
                    mount = $placeholder.data('oneyMount'),
                    checkout = __moduleName__Module.oney.checkout,
                    hide = function () {
                        checkout.hideIfCurrent($placeholder, key, mount);
                    };

                if (!id || !business_transaction_code || !payment_amount || !country || !merchant_guid) {
                    return;
                }

                payplug_utilities.loadScript(window['__moduleName___oney_loader_url'], function () {
                    waitForOneyWidget(function () {
                        // A placeholder replaced or remounted meanwhile has its own load.
                        if (!checkout.isCurrent($placeholder, key, mount)) {
                            return;
                        }
                        oneyMerchantApp.loadCheckoutSection({
                            options: {
                                country: country,
                                language: window['__moduleName___oney_language'],
                                merchant_guid: merchant_guid,
                                payment_amount: payment_amount,
                                filter_by: 'business_transaction_code',
                                business_transaction_code: business_transaction_code,
                                checkout_placeholder: '#' + id,
                                errorCallback: hide
                            }
                        });
                    }, function () {
                        // oneyMerchantApp never showed up after the loader ran: hide the
                        // placeholder, the rest of the checkout stays usable.
                        hide();
                    });
                }, function () {
                    // Oney unavailable (loader blocked/unreachable): hide the placeholder,
                    // the rest of the checkout (other payment methods) stays usable.
                    hide();
                });
            },
        },
        required: {
            props: {
                identifier: '__moduleName__OneyRequired'
            },
            init: function () {
                var required = this,
                    identifier = required.props.identifier;
                $document
                    .on('click', '.' + identifier + '_close', required.close)
                    .on('submit', '.' + identifier, required.submit)
                    .on('keyup focusout', '.' + identifier + ' input', required.check);
            },
            check: function () {
                var required = __moduleName__Module.oney.required,
                    identifier = required.props.identifier,
                    is_valid = true,
                    $fields = $('.' + identifier + '_input');

                $fields.each(function () {
                    var $input = $(this),
                        type = $input.data('type'),
                        value = $input.val(),
                        valid_input = value.length;

                    switch (type) {
                        case 'email' :
                            var at = value.indexOf('@', 1),
                                dot = value.indexOf('.', at + 1),
                                plus = value.indexOf('+', 1),
                                is_email = at > 0 && dot > 0 && plus < 0;
                            valid_input = valid_input && is_email;
                            break;
                        case 'mobile_phone_number' :
                            valid_input = valid_input && value.length < 16 && value.length > 8;
                            break;
                        case 'address1' :
                            valid_input = valid_input && value.length < 129;
                            break;
                        case 'postcode' :
                            valid_input = valid_input && value.length < 6;
                            break;
                        case 'city' :
                        case 'first_name' :
                        case 'last_name' :
                            valid_input = valid_input && value.length < 33;
                            break;
                        default :
                            break;
                    }

                    if (valid_input) {
                        $input.removeClass('-error');
                    } else {
                        $input.addClass('-error');
                    }

                    is_valid = is_valid && valid_input;
                });
            },
            close: function (event) {
                event.preventDefault();
                event.stopPropagation();
                __moduleName__Module.oney.required.reset();
                __moduleName__Module.popup.close();
            },
            reset: function () {
                var required = this,
                    identifier = required.props.identifier;
                $('.' + identifier).find('input').each(function () {
                    var $field = $(this);
                    $field.val('');

                    if ($field.is('.-tocheck')) {
                        $field.addClass('-error');
                    }
                });
            },
            save: function (payment_data) {
                var required = this,
                    identifier = required.props.identifier,
                    data = {
                        _ajax: 1,
                        savePaymentData: 1,
                        payment_data: payment_data
                    };

                $('.' + identifier + '_message').removeClass('-success').removeClass('-error');

                $.ajax({
                    url: window['__moduleName___ajax_url'] + '?rand=' + new Date().getTime(),
                    headers: {"cache-control": "no-cache"},
                    type: 'POST',
                    async: true,
                    cache: false,
                    dataType: 'json',
                    data: data,
                    success: function (data) {
                        if (data.result) {
                            $('.' + identifier + '_validation').addClass('-show');
                            window.setTimeout(function () {
                                $('.' + identifier + '_validation').addClass('-appear');
                            });
                            window.setTimeout(function () {
                                __moduleName__Module.popup.close();
                            }, 5000);
                        } else {
                            var errors = '';
                            for (var error in data.message) {
                                if (error !== 'indexOf') {
                                    errors += $('<p />').html(data.message[error]).text() + "\n";
                                }
                            }

                            $('.' + identifier + '_message').addClass('-error').html(errors);
                        }
                    }
                });
            },
            submit: function (event) {
                event.preventDefault();
                event.stopPropagation();

                var payment_data = {},
                    $required = $('.__moduleName__OneyRequired'),
                    $fields = $required.find('input');

                $fields.each(function () {
                    var $el = $(this), name = $el.attr('name'), value = null;
                    if ($el.is('input[type=radio]')) {
                        value = $('input[name="' + name + '"]:selected').val();
                    } else if ($el.is('input[type=checkbox]')) {
                        value = $('input[name="' + name + '"]:checked').val();
                    } else {
                        value = $el.val()
                    }
                    payment_data[name] = value;
                });

                return __moduleName__Module.oney.required.save(payment_data);
            },
        },
    },
    popup: {
        props: {
            identifier: '__moduleName__Popin',
        },
        init: function () {
            var popup = this,
                props = popup.props;

            $document.on('click', '.' + props.identifier + '_close', popup.close)
                .on('click', function (event) {
                    var $clicked = $(event.target);
                    if ($clicked.is('.' + props.identifier) && $('.' + props.identifier).is('.-open')) {
                        popup.close();
                    }
                });
        },
        set: function (content) {
            var popup = __moduleName__Module.popup,
                props = popup.props;
            if (!sanitizePopupHtml(content)) {
                return;
            }
            if ($('.' + props.identifier).length) {
                popup.close();
            } else {
                popup.create();
            }
            popup.hydrate(content);
            popup.open();


        },
        setDeleteCardPopup: function (content) {
            var popup = __moduleName__Module.popup,
                props = popup.props;
            popup.create();
            popup.hydrate(content);
            popup.open();
            $document.on('click', 'button[name="card_deleted"]', __moduleName__Module.popup.close);
        },
        open: function () {
            var props = __moduleName__Module.popup.props;
            var popin = $('.' + props.identifier);
            popin.addClass('-open');
            window.setTimeout(function () {
                popin.addClass('-show');
            }, 0);
        },
        close: function () {
            var props = __moduleName__Module.popup.props;
            var popin = $('.' + props.identifier);

            popin.removeClass('-show');
            popin.removeClass('-open');


        },
        remove: function () {
            var {popup} = __moduleName__Module.tools,
                {identifier} = popup.props,
                $popup = $('.' + identifier);

            $popup.remove();
        },
        create: function () {
            var props = __moduleName__Module.popup.props,
                html = '<div class="' + props.identifier + '"><button class="' + props.identifier + '_close"></button><div class="' + props.identifier + '_content"></div></div>';
            $('body').append(html);
        },
        hydrate: function (content) {
            var props = __moduleName__Module.popup.props;
            $('.' + props.identifier + '_content').html(content);
        }
    },
    tools: {
        loadSpinner: function () {
            $('.__moduleName__IntegratedPayment').append('<div class="ipOverlay -disabled">');
            html = '<div class="ipOverlay_inner" ><div class="ipOverlay__content"><span class="ipOverlay_spinner"></span</div></div>';
            $('.ipOverlay').append(html);

            $('.ipOverlay').removeClass('-disabled');
            $('.ipOverlay').addClass('-show');
        },
        removeSpinner: function () {
            $('.ipOverlay').remove();
        },
    },
    validation: {
        props: {
            identifier: '__moduleName__Validation',
            duration: 1,
            attemps: {
                current: 0,
                limit: 5,
                // last tries allowed while the order is still being created elsewhere
                extra: 5,
                interval: 2000,
            },
            query: null
        },
        init: function () {
            const {validation} = __moduleName__Module;
            validation.try();
        },
        try: function (last_try) {
            const {validation} = __moduleName__Module;
            if (validation.props.query != null) {
                validation.props.query.abort();
                validation.props.query = null;
            }

            let data = {
                _ajax: 1,
                cartid: window['ajax_cart_id'],
            }
            if (typeof last_try != 'undefined' && last_try) {
                data['last_try'] = 1;
            }

            validation.props.query = $.ajax({
                type: 'POST',
                url: window['validation_ajax_url'],
                dataType: 'json',
                data: data,
                error: function (jqXHR, textStatus, errorThrown) {
                    console.log(jqXHR, textStatus, errorThrown);
                },
                success: function (data) {
                    if (typeof data.action != 'undefined') {
                        switch (data.action) {
                            case 'redirect':
                                validation.actions.redirect(data.redirected_url);
                                break;
                            case 'wait':
                                validation.actions.wait(data.redirected_url);
                                break;
                            default:
                                break;
                        }
                    }
                },
            });
        },
        actions: {
            redirect: function (url) {
                window.location.href = url;
            },
            wait: function (fallback_url) {
                let {validation} = __moduleName__Module,
                    {props} = validation,
                    {attemps} = props;

                // update attemps
                attemps.current++;
                props.attemps = attemps;

                if (fallback_url && attemps.current > attemps.limit + attemps.extra) {
                    validation.actions.redirect(fallback_url);
                    return;
                }

                let last_try = attemps.current >= attemps.limit;
                setTimeout(() => {
                    validation.try(last_try);
                }, attemps.interval);
            }
        }
    },
    hosted_fields: {
        props: {
            identifier: '__moduleName__HostedFields',
            root: '__moduleName__HostedFields',
            paymentOptionId: null,
            instance: null,
            fieldsInvalid: {cardHolder: true, pan: true, exp: true, cvv: true},
            fieldsEmpty: {cardHolder: true, pan: true, exp: true, cvv: true},
            attempts: 0,
            maxAttempts: 30,
            // Stops a double click from firing a second createToken()/AJAX round-trip.
            submited: false,
            // Watchdog: createToken() is SDK code that may never call back, which would leave submited stuck.
            submitTimeoutId: null,
            // Lets a late callback or watchdog from a superseded attempt detect it is stale.
            submitAttemptId: 0,
            // The create request is in flight: a re-render must not drop the fields it came from.
            requestPending: false,
            remountPending: false,
            opcBound: false,
        },
        // The pay-with-{option id}-form wrapper is rendered the same way by the classic theme, Hummingbird
        // and the One Page Checkout, unlike the id of the option form inside it.
        resolveContext: function () {
            var hosted = __moduleName__Module.hosted_fields,
                $method = $('input[name=method][value=hosted_fields]').first(),
                $wrapper = $method.closest('[id^="pay-with-"][id$="-form"]'),
                $form = $('.' + hosted.props.identifier).first();

            if (!$wrapper.length || !$form.length) {
                return null;
            }

            return {
                optionId: $wrapper.attr('id').replace(/^pay-with-/, '').replace(/-form$/, ''),
                $form: $form,
            };
        },
        // A form without the marker comes from a new render of the payment section: the SDK instance
        // and the pending submit belong to the replaced DOM.
        resetMount: function ($form) {
            var hosted = __moduleName__Module.hosted_fields;
            if ($form.data('payplugHfMounted')) {
                return;
            }

            hosted.props.instance = null;
            hosted.props.attempts = 0;
            for (var key in hosted.props.fieldsInvalid) {
                hosted.props.fieldsInvalid[key] = true;
                hosted.props.fieldsEmpty[key] = true;
            }
            $form.data('payplugHfMounted', true);
            hosted.interruptAttempt();
        },
        // Drops the attempt of the replaced or removed fields: a late tokenization callback or watchdog
        // is ignored. A tokenization under way is reported to the shopper and logged.
        interruptAttempt: function () {
            var hosted = __moduleName__Module.hosted_fields,
                interrupted = hosted.props.submited;

            clearTimeout(hosted.props.submitTimeoutId);
            hosted.props.submitTimeoutId = null;
            hosted.props.submitAttemptId += 1;
            hosted.props.submited = false;

            if (interrupted) {
                $('.' + hosted.props.root + '_error.-payment')
                    .text(window['payplug_hosted_fields_error_generic'])
                    .addClass('-show');
                addLogger('OPC_PAYMENT_SECTION_RERENDERED : hosted fields payment attempt interrupted before the payment creation');
            }
        },
        init: function () {
            var hosted = __moduleName__Module.hosted_fields,
                context;

            // The create request decides what happens next (3DS redirect or error on the page):
            // the remount waits for its answer.
            if (hosted.props.requestPending) {
                hosted.props.remountPending = true;
                return;
            }

            context = hosted.resolveContext();
            hosted.props.paymentOptionId = context ? context.optionId : null;
            if (typeof $document !== 'undefined') {
                $document.off('click.hostedFieldsMount');
                if (!context) {
                    $document.off('submit.hostedFields');
                }
            }
            if (!context) {
                hosted.interruptAttempt();
                return;
            }
            hosted.resetMount(context.$form);

            // The SDK iframes can fail to render in a hidden container: mount once the option is selected.
            if (typeof $document !== 'undefined') {
                $document.on('click.hostedFieldsMount', '#' + hosted.props.paymentOptionId, hosted.mountIfNewCard);
                if ($('#' + hosted.props.paymentOptionId).prop('checked')) {
                    hosted.mountIfNewCard();
                }
            }

            hosted.bindCardholder();
            hosted.bindSavedAliases();
            hosted.attachFormValidateListener();
        },
        opc: {
            bindEvents: function () {
                var hosted = __moduleName__Module.hosted_fields;

                if (!canBindOpcEvents(hosted.props.opcBound)) {
                    return;
                }
                hosted.props.opcBound = true;

                // Deferred until the One Page Checkout has shown the selected option of the new list.
                prestashop.on('opcPaymentMethodsUpdated', function () {
                    setTimeout(hosted.init, 0);
                });
                prestashop.on('opcPaymentMethodSelected', function (payload) {
                    if (payload && payload.paymentOptionId === hosted.props.paymentOptionId) {
                        hosted.mountIfNewCard();
                    }
                });
            },
        },
        // A preselected saved alias keeps the new-card wrapper hidden: never mount the iframes
        // inside it, wait for "pay with a new card" instead.
        mountIfNewCard: function () {
            var hosted = __moduleName__Module.hosted_fields;
            if (hosted.syncNewCardFields()) {
                hosted.setup();
            }
        },
        // The server hides the new-card wrapper whenever saved aliases exist, but the browser may
        // restore "pay with a new card" as checked (reload, back/forward): follow the radio state.
        syncNewCardFields: function () {
            var isNewCard = !__moduleName__Module.hosted_fields.isAliasSelected();
            $('#hf-new-card-fields')[isNewCard ? 'removeClass' : 'addClass']('-hide');
            return isNewCard;
        },
        isAliasSelected: function () {
            var $selected = $('.hf-alias-radio:checked');
            return $selected.length > 0 && $selected.val() !== '';
        },
        bindSavedAliases: function () {
            var hosted = __moduleName__Module.hosted_fields;
            if (typeof $document == 'undefined' || !$('.hf-alias-radio').length) {
                return;
            }
            // init() runs twice (document ready + hosted_fields.tpl): namespaced so off() drops
            // the previous binding, same as bindCardholder().
            $document.off('change.hostedFieldsAlias')
                .on('change.hostedFieldsAlias', '.hf-alias-radio', hosted.onPaymentChoiceChange);
            hosted.syncNewCardFields();
        },
        onPaymentChoiceChange: function () {
            var hosted = __moduleName__Module.hosted_fields,
                isNewCard = hosted.syncNewCardFields();
            $('.' + hosted.props.root + '_error.-payment').removeClass('-show').text('');
            if (isNewCard) {
                // The radios live in the selected, hence visible, payment option.
                hosted.setup();
            }
        },
        setup: function () {
            var hosted = __moduleName__Module.hosted_fields;
            if (hosted.props.instance) {
                return;
            }
            if (typeof window.dalenys === 'undefined' || typeof window.dalenys.hostedFields === 'undefined') {
                if (hosted.props.attempts++ >= hosted.props.maxAttempts) {
                    console.error('[HostedFields] SDK not available after ' + hosted.props.maxAttempts + ' attempts');
                    // Otherwise form.validate() would keep failing with no visible feedback.
                    $('.' + hosted.props.root + '_error.-payment')
                        .text(window['payplug_hosted_fields_error_generic'])
                        .addClass('-show');
                    return;
                }
                setTimeout(hosted.setup, 300);
                return;
            }
            hosted.props.instance = window.dalenys.hostedFields({
                companyId: window['hosted_company_id'], // PAYPLUG_OAUTH_COMPANY_ID
                identifier: window['payplug_hosted_fields_identifier'],
                fields: {
                    brand: {
                        id: "hosted-brand-container",
                        version: 2,
                        useInlineSelection: true, // to use the new version of the brand selector component
                    },
                    card: {
                        id: 'hosted-card-container',
                        placeholder: placeholderPan,
                        onInput: function (event) {
                            hosted.handleFieldEvent('pan', event);
                        },
                    },
                    expiry: {
                        id: 'hosted-expiry-container',
                        placeholder: placeholderExp,
                        onInput: function (event) {
                            hosted.handleFieldEvent('exp', event);
                        },
                    },
                    cryptogram: {
                        id: 'hosted-cvv-container',
                        placeholder: placeholderCvv,
                        onInput: function (event) {
                            hosted.handleFieldEvent('cvv', event);
                        },
                    },
                },
            });
            if (hosted.props.instance && hosted.props.instance.load) {
                hosted.props.instance.load();
            }
        },
        handleFieldEvent: function (field, event) {
            var hosted = __moduleName__Module.hosted_fields;
            var root = hosted.props.root;
            var $error = $('.' + root + '_error.-' + field);
            if (event.type === 'invalid') {
                var isEmpty = event.errorName === 'FIELD_EMPTY';
                $error.find('span.invalidField')[isEmpty ? 'addClass' : 'removeClass']('-hide');
                $error.find('span.emptyField')[isEmpty ? 'removeClass' : 'addClass']('-hide');
                $('.' + root + '_container.-' + field).addClass('-invalid');
                hosted.props.fieldsInvalid[field] = true;
                hosted.props.fieldsEmpty[field] = isEmpty;
            } else if (event.type === 'valid') {
                $error.find('span.invalidField').addClass('-hide');
                $error.find('span.emptyField').addClass('-hide');
                $('.' + root + '_container.-' + field).removeClass('-invalid');
                hosted.props.fieldsInvalid[field] = false;
                hosted.props.fieldsEmpty[field] = false;
            }
        },
        bindCardholder: function () {
            var hosted = __moduleName__Module.hosted_fields;
            var root = hosted.props.root;
            var $input = $('#hf-cardholder');
            if (!$input.length) {
                return;
            }
            var update = function () {
                var value = ($input.val() || '').trim();
                var empty = value.length === 0;
                var invalid = !empty && value.length < 2;
                hosted.props.fieldsEmpty.cardHolder = empty;
                hosted.props.fieldsInvalid.cardHolder = invalid;
                var $error = $('.' + root + '_error.-cardHolder');
                $error.find('span.emptyField')[empty ? 'removeClass' : 'addClass']('-hide');
                $error.find('span.invalidField')[(!empty && invalid) ? 'removeClass' : 'addClass']('-hide');
            };
            // init() runs twice and `update` is a new closure each time: namespaced so off() drops the old one.
            $input.off('input.hostedFieldsCardholder blur.hostedFieldsCardholder')
                .on('input.hostedFieldsCardholder blur.hostedFieldsCardholder', update);
            update();
        },
        attachFormValidateListener: function () {
            var hosted = __moduleName__Module.hosted_fields;
            if (typeof $document == 'undefined') {
                return;
            }
            // init() runs twice: namespaced and unbound first, or the payment would be submitted twice.
            $document.off('submit.hostedFields').on('submit.hostedFields', 'form', hosted.form.validate);
        },
        form: {
            validate: function (event) {
                var hosted = __moduleName__Module.hosted_fields,
                    payment_option_id = hosted.props.paymentOptionId,
                    isHostedFields = !!payment_option_id
                        && payment_option_id == $('input[name="payment-option"]:checked').attr('id');

                // The submit listener is global: ignore the other payment options.
                if (typeof event != 'undefined' && !isHostedFields) {
                    return;
                }

                // Reset on every failure path and by the watchdog; success redirects away.
                if (hosted.props.submited) {
                    return false;
                }

                if (typeof event != 'undefined' && isHostedFields) {
                    event.preventDefault();
                    event.stopPropagation();
                }

                if (hosted.isAliasSelected()) {
                    hosted.props.submited = true;
                    hosted.form.submitAlias($('.hf-alias-radio:checked').val());
                    return false;
                }

                var invalid = Object.keys(hosted.props.fieldsInvalid).some(function (key) {
                    return hosted.props.fieldsInvalid[key] || hosted.props.fieldsEmpty[key];
                });
                if (invalid || !hosted.props.instance || !hosted.props.instance.createToken) {
                    return false;
                }
                hosted.props.submited = true;
                hosted.props.submitAttemptId += 1;
                var attemptId = hosted.props.submitAttemptId;
                // 20s covers a slow tokenization while still recovering a stuck form.
                hosted.props.submitTimeoutId = setTimeout(function () {
                    hosted.form.onSubmitTimeout(attemptId);
                }, 20000);
                hosted.props.instance.createToken(function (result) {
                    hosted.form.onTokenCreated(attemptId, result);
                });
                return false;
            },
            onSubmitTimeout: function (attemptId) {
                var hosted = __moduleName__Module.hosted_fields;
                // Superseded: submited belongs to the newer attempt now.
                if (attemptId !== hosted.props.submitAttemptId) {
                    return;
                }
                if (!hosted.props.submited) {
                    return;
                }
                hosted.props.submited = false;
                $('.' + hosted.props.root + '_error.-payment')
                    .text(window['payplug_hosted_fields_error_generic'])
                    .addClass('-show');
            },
            onTokenCreated: function (attemptId, result) {
                var hosted = __moduleName__Module.hosted_fields;
                // Stale callback: return before clearTimeout(), which would clear the newer attempt's watchdog.
                if (attemptId !== hosted.props.submitAttemptId) {
                    return;
                }
                clearTimeout(hosted.props.submitTimeoutId);
                var root = hosted.props.root;
                var $paymentError = $('.' + root + '_error.-payment');

                if (!result || result.execCode !== '0000') {
                    hosted.props.submited = false;
                    $paymentError.text(window['payplug_hosted_fields_error_generic']).addClass('-show');
                    return;
                }

                var brand = (result.selectedBrand || '').toLowerCase();
                if ((window['payplug_hosted_fields_accepted_brands'] || []).indexOf(brand) === -1) {
                    hosted.props.submited = false;
                    $paymentError.text(window['payplug_hosted_fields_error_unsupported_brand']).addClass('-show');
                    return;
                }

                $paymentError.removeClass('-show').text('');
                $('#hf-token').val(result.hfToken);
                $('#hf-selected-brand').val(brand);
                hosted.form.submit(result.hfToken, brand);
            },
            submit: function (hfToken, selectedBrand) {
                var hosted = __moduleName__Module.hosted_fields;
                hosted.props.requestPending = true;
                $.ajax({
                    type: 'POST',
                    url: window['payplug_hosted_fields_uhf_url'],
                    dataType: 'json',
                    data: {
                        hfToken: hfToken,
                        selectedBrand: selectedBrand,
                        save_card: $('#hf-save-card').is(':checked') ? 1 : 0,
                        // window['ajax_cart_id'] only exists on the validation page.
                        id_cart: $('input[name="id_cart"]').val(),
                        cardholderName: $('#hf-cardholder').val(),
                        // CSRF check: the server only creates a payment for a POST carrying this token.
                        static_token: (window['prestashop'] || {}).static_token,
                    },
                    error: hosted.form.onSubmitError,
                    success: hosted.form.onSubmitResponse,
                });
            },
            // Saved alias: no tokenization, ownership checked server-side. idPayplugAlias is the
            // module's row id, so the Unified API alias never reaches the page.
            submitAlias: function (idPayplugAlias) {
                var hosted = __moduleName__Module.hosted_fields;
                hosted.props.requestPending = true;
                $.ajax({
                    type: 'POST',
                    url: window['payplug_hosted_fields_uhf_url'],
                    dataType: 'json',
                    data: {
                        id_payplug_alias: idPayplugAlias,
                        id_cart: $('input[name="id_cart"]').val(),
                        static_token: (window['prestashop'] || {}).static_token,
                    },
                    error: hosted.form.onSubmitError,
                    success: hosted.form.onSubmitResponse,
                });
            },
            // Runs the remount a re-render asked for while the create request was in flight.
            onRequestDone: function () {
                var hosted = __moduleName__Module.hosted_fields;
                hosted.props.requestPending = false;
                if (hosted.props.remountPending) {
                    hosted.props.remountPending = false;
                    hosted.init();
                }
            },
            onSubmitError: function () {
                var hosted = __moduleName__Module.hosted_fields;
                hosted.props.submited = false;
                hosted.form.onRequestDone();
                $('.' + hosted.props.root + '_error.-payment')
                    .text(window['payplug_hosted_fields_error_generic'])
                    .addClass('-show');
            },
            onSubmitResponse: function (resp) {
                var hosted = __moduleName__Module.hosted_fields;
                if (resp && resp.result) {
                    if (resp.return_url) {
                        window.location.href = resp.return_url;
                        return;
                    }
                    hosted.props.submited = false;
                    hosted.form.onRequestDone();
                    return;
                }
                hosted.props.submited = false;
                hosted.form.onRequestDone();
                var message = (resp && resp.message) ? resp.message : window['payplug_hosted_fields_error_generic'];
                $('.' + hosted.props.root + '_error.-payment')
                    .text(message)
                    .addClass('-show');
            },
        },
    },
};

$(document).ready(function () {
    $document = $(document);
    $window = $(window);
    __moduleName__Module.init();
});

window['__moduleName__Module'] = __moduleName__Module;
